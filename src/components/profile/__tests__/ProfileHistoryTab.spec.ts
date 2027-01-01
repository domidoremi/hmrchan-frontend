import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

const language = ref('')
const locale = ref('en')

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => ({
  authStore: { user: { id: 'account-a' } as { id: string } | null },
  routerPush: vi.fn(),
  cachePreview: vi.fn(),
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
  },
  clearBrowsingHistory: vi.fn(),
  deleteBrowsingHistory: vi.fn(),
  clearViewRecords: vi.fn(),
  getBrowsingHistory: vi.fn(),
  getStats: vi.fn(),
  getSummary: vi.fn(),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => (language.value ? `${language.value}:${key}` : key),
    locale,
  }),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: state.routerPush,
  }),
}))

vi.mock('@/stores', () => {
  state.authStore = reactive(state.authStore)
  return { useAuthStore: () => state.authStore, useToastStore: () => state.toastStore }
})

vi.mock('@/api', () => ({
  ApiError: class MockApiError extends Error {},
  historyService: {
    clearBrowsingHistory: state.clearBrowsingHistory,
    deleteBrowsingHistory: state.deleteBrowsingHistory,
    getBrowsingHistory: state.getBrowsingHistory,
    getStats: state.getStats,
    getSummary: state.getSummary,
  },
}))

vi.mock('@/api/summaryCounts', () => ({
  normalizeHistorySummaryCounts: vi.fn((value: { history?: number | null }) => ({
    history: value.history ?? null,
  })),
}))

const pageSize = ref(20)

vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSize,
}))

vi.mock('@/composables/useViewTracking', () => ({ clearViewRecords: state.clearViewRecords }))

vi.mock('@/utils/thumbnailPresentation', () => ({
  cachePostThumbnailPreview: state.cachePreview,
}))

vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: { template: '<div class="skeleton-stub" />' },
}))
vi.mock('@/components/ui/ThumbnailImage.vue', () => ({
  default: {
    inheritAttrs: false,
    props: ['src', 'alt'],
    template:
      '<img v-if="src" v-bind="$attrs" :src="src" :alt="alt" /><slot v-else name="fallback" />',
  },
}))

import ProfileHistoryTab from '../ProfileHistoryTab.vue'
import ProfileTabHeader from '../ProfileTabHeader.vue'

describe('ProfileHistoryTab', () => {
  function mountHistory(showHeader = true, attachTo?: HTMLElement) {
    return mount(ProfileHistoryTab, {
      props: { showHeader },
      ...(attachTo ? { attachTo } : {}),
      global: { mocks: { $t: (key: string) => key }, stubs: { teleport: true } },
    })
  }

  function page(id: number, cursor: string | null = null) {
    return {
      items: [
        {
          id,
          content_uuid: `post-${id}`,
          post_id: `post-${id}`,
          post_title: `Page ${id}`,
          created_at: '2026-04-14T10:00:00Z',
        },
      ],
      has_more: cursor !== null,
      next_cursor: cursor,
    }
  }

  const postId = '019b0691-5a91-7f52-b703-0bb6ef8c5e20'
  const firstVisit = {
    id: '019b0691-5a91-7f52-b703-0bb6ef8c5e21',
    content_type: 'post',
    content_uuid: postId,
    post_title: 'Forest',
    created_at: '2026-12-19T16:00:00Z',
  }
  const earlierVisit = {
    ...firstVisit,
    id: '019b0691-5a91-7f52-b703-0bb6ef8c5e22',
    created_at: '2026-12-19T11:00:00Z',
  }

  async function confirmVisit(wrapper: ReturnType<typeof mountHistory>) {
    await wrapper.get('.remove-history-btn').trigger('click')
    const dialog = wrapper.get('[role="alertdialog"]')
    expect(dialog.text()).toContain('profile.confirmDeleteHistoryItem')
    expect(dialog.text()).not.toContain('profile.confirmClearHistory')
    await dialog.get('button:last-child').trigger('click')
    await flushPromises()
  }

  beforeEach(() => {
    language.value = ''
    locale.value = 'en'
    window.history.replaceState(null, '')
    state.authStore.user = { id: 'account-a' }
    transitionAuthSessionScope('account-a')
    pageSize.value = 20
    state.routerPush.mockReset()
    state.cachePreview.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
    state.clearBrowsingHistory.mockReset().mockResolvedValue(undefined)
    state.deleteBrowsingHistory.mockReset().mockResolvedValue(undefined)
    state.clearViewRecords.mockReset().mockResolvedValue(undefined)
    state.getStats.mockReset()
    state.getSummary.mockReset()
    state.getBrowsingHistory.mockReset()
    state.getStats.mockResolvedValue({ history: 2 })
    state.getSummary.mockResolvedValue({ history: 2 })
    state.getBrowsingHistory.mockResolvedValue({
      items: [
        {
          id: 1,
          content_uuid: 'post-1',
          post_id: 'post-1',
          post_title: 'Older title',
          post_thumbnail_url:
            'https://momichan.com/api/v1/media/223e4567-e89b-12d3-a456-426614174000/thumbnail?size=medium',
          author_name: 'fallback-author',
          created_at: '2026-04-14T10:00:00Z',
          content_preview: {
            title: 'Preview title',
            thumbnail_url:
              'https://momichan.com/api/v1/media/323e4567-e89b-12d3-a456-426614174000/thumbnail?size=medium',
            author_name: 'preview-author',
          },
        },
        {
          id: 2,
          content_uuid: 'post-2',
          post_id: 'post-2',
          post_title: '',
          post_thumbnail_url: null,
          author_name: 'history-author',
          viewed_at: '2026-04-14T11:00:00Z',
          content_preview: null,
        },
      ],
      has_more: false,
      next_cursor: null,
    })
  })

  afterEach(() => {
    transitionAuthSessionScope(null)
  })

  it('updates loaded fallback titles after changing language without refetching history', async () => {
    state.getBrowsingHistory.mockResolvedValueOnce({
      items: [
        { id: 1, content_uuid: 'post-1', post_title: 'Saved title' },
        { id: 2, content_uuid: 'post-2', post_title: '' },
        { id: 3, content_type: 'author', content_uuid: 'author-1' },
      ],
      has_more: false,
      next_cursor: null,
    })
    const wrapper = mountHistory()
    await flushPromises()
    expect(wrapper.findAll('h3').map((title) => title.text())).toEqual([
      'Saved title',
      'profile.unknownPost',
      'nav.authorDetail',
    ])
    const titledCard = wrapper.get('.history-card')
    expect(titledCard.get('.post-preview-card__placeholder-label').text()).toBe(
      'profile.noHistoryThumbnail'
    )
    expect(titledCard.text()).not.toContain('profile.unknownPost')
    expect(titledCard.find('.post-preview-card__placeholder-hint').exists()).toBe(false)

    language.value = 'changed'
    await flushPromises()
    expect(wrapper.findAll('h3').map((title) => title.text())).toEqual([
      'Saved title',
      'changed:profile.unknownPost',
      'changed:nav.authorDetail',
    ])
    expect(state.getBrowsingHistory).toHaveBeenCalledTimes(1)
  })

  it('preserves visit cards and keyboard focus when translated day headings change', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-30T12:00:00'))
    try {
      state.getBrowsingHistory.mockResolvedValueOnce({
        items: [
          { id: 1, post_id: 'post-1', viewed_at: new Date().toISOString() },
          { id: 2, post_id: 'post-2', viewed_at: new Date('2026-11-29T12:00:00').toISOString() },
        ],
        has_more: false,
        next_cursor: null,
      })
      const wrapper = mountHistory(false, document.body)
      await flushPromises()
      const groups = wrapper.findAll('.history-group')
      const cards = wrapper.findAll<HTMLElement>('.history-card')
      cards[1]!.element.focus()
      expect(document.activeElement).toBe(cards[1]!.element)

      language.value = 'changed'
      await flushPromises()

      expect(wrapper.findAll('.group-label').map((label) => label.text())).toEqual([
        'changed:common.today',
        'changed:common.yesterday',
      ])
      expect.soft(document.activeElement).toBe(cards[1]!.element)
      expect.soft(wrapper.findAll('.history-group')[0]!.element).toBe(groups[0]!.element)
      expect.soft(wrapper.findAll('.history-card')[1]!.element).toBe(cards[1]!.element)
      expect(state.getBrowsingHistory).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['en', 'ja', 'zh-CN', 'zh-TW'])(
    'formats visit times with the application locale %s',
    async (selectedLocale) => {
      locale.value = selectedLocale
      const wrapper = mountHistory()
      await flushPromises()
      const formatter = new Intl.DateTimeFormat(selectedLocale, {
        hour: '2-digit',
        minute: '2-digit',
      })
      expect(wrapper.findAll('.card-time').map((time) => time.text())).toEqual(
        ['2026-04-14T10:00:00Z', '2026-04-14T11:00:00Z'].map((time) =>
          formatter.format(new Date(time))
        )
      )
    }
  )

  it('updates visit times when the application locale changes without refetching history', async () => {
    const wrapper = mountHistory()
    await flushPromises()
    const initialTimes = wrapper.findAll('.card-time').map((time) => time.text())

    locale.value = 'ja'
    await flushPromises()
    const formatter = new Intl.DateTimeFormat('ja', { hour: '2-digit', minute: '2-digit' })
    const updatedTimes = wrapper.findAll('.card-time').map((time) => time.text())
    expect(updatedTimes).toEqual(
      ['2026-04-14T10:00:00Z', '2026-04-14T11:00:00Z'].map((time) =>
        formatter.format(new Date(time))
      )
    )
    expect(updatedTimes).not.toEqual(initialTimes)
    expect(state.getBrowsingHistory).toHaveBeenCalledOnce()
  })

  it('prefers preview thumbnail fields, preserves placeholder fallback, and routes using the normalized preview target', async () => {
    const wrapper = mountHistory(false)

    await flushPromises()

    expect(wrapper.attributes('data-testid')).toBe('profile-history-tab')
    expect(state.getBrowsingHistory).toHaveBeenCalledWith(
      {
        limit: 20,
        cursor: null,
        include_preview: true,
      },
      expect.any(Object)
    )

    expect(wrapper.findAll('.history-card')).toHaveLength(2)
    const first = wrapper.get('.history-entry:first-child .history-card')
    const second = wrapper.get('.history-entry:last-child .history-card')
    expect(first.get('h3').text()).toBe('Preview title')
    expect(first.get('img').attributes('src')).toBe(
      'https://momichan.com/api/v1/media/323e4567-e89b-12d3-a456-426614174000/thumbnail?size=medium'
    )
    expect(second.find('img').exists()).toBe(false)
    expect(second.get('h3').text()).toBe('profile.unknownPost')
    expect(second.get('.post-preview-card__placeholder-label').text()).toBe(
      'profile.noHistoryThumbnail'
    )
    expect(second.find('.post-preview-card__placeholder-hint').exists()).toBe(false)

    await first.trigger('click')

    expect(state.cachePreview).toHaveBeenCalledWith(
      'post-1',
      'https://momichan.com/api/v1/media/323e4567-e89b-12d3-a456-426614174000/thumbnail?size=medium'
    )
    expect(state.routerPush).toHaveBeenCalledWith(
      '/post/post-1?mediaId=323e4567-e89b-12d3-a456-426614174000'
    )
    await second.trigger('click')
    expect(state.routerPush).toHaveBeenLastCalledWith('/post/post-2')
  })

  it.each([
    ['2026-03-09', '2026-03-08', '2026-03-02'],
    ['2026-11-02', '2026-11-01', '2026-10-26'],
    ['2027-01-01', '2026-12-31', '2026-12-25'],
  ])('groups visits by local midnight on %s', async (today, yesterday, weekAgo) => {
    vi.stubEnv('TZ', 'America/New_York')
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(`${today}T12:00:00`))
      const visit = (id: number, date: string, minutes = 0) => {
        const midnight = new Date(`${date}T00:00:00`)
        midnight.setMinutes(minutes)
        return {
          id,
          post_id: `post-${id}`,
          post_title: `Visit ${id}`,
          created_at: midnight.toISOString(),
        }
      }
      state.getBrowsingHistory.mockResolvedValueOnce({
        items: [
          visit(1, today),
          visit(2, yesterday),
          visit(3, yesterday, -1),
          visit(4, weekAgo),
          visit(5, weekAgo, -1),
        ],
        has_more: false,
      })
      const wrapper = mountHistory(false)
      await flushPromises()
      const groups = wrapper.findAll('.history-group').map((group) => ({
        label: group.get('.group-label').text(),
        titles: group.findAll('.history-card h3').map((title) => title.text()),
      }))
      expect(groups).toEqual([
        { label: 'common.today', titles: ['Visit 1'] },
        { label: 'common.yesterday', titles: ['Visit 2'] },
        { label: 'common.thisWeek', titles: ['Visit 3', 'Visit 4'] },
        { label: 'common.earlier', titles: ['Visit 5'] },
      ])
    } finally {
      vi.useRealTimers()
      vi.unstubAllEnvs()
    }
  })

  it.each([
    ['2026-03-08', '2026-03-09', 23],
    ['2026-11-01', '2026-11-02', 25],
    ['2026-12-31', '2027-01-01', 24],
  ])('regroups a mounted history at local midnight after %s', async (today, tomorrow, dayHours) => {
    vi.stubEnv('TZ', 'America/New_York')
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    let wrapper: ReturnType<typeof mountHistory> | undefined
    try {
      vi.setSystemTime(new Date(`${today}T00:00:00`))
      state.getBrowsingHistory.mockResolvedValueOnce({
        items: [{ id: 1, post_id: 'post-1', created_at: new Date().toISOString() }],
        has_more: false,
      })
      wrapper = mountHistory(false)
      await flushPromises()
      expect(wrapper.get('.group-label').text()).toBe('common.today')

      await vi.advanceTimersByTimeAsync(dayHours * 60 * 60 * 1000 - 1)
      expect(wrapper.get('.group-label').text()).toBe('common.today')
      await vi.advanceTimersByTimeAsync(1)
      expect(new Date().getTime()).toBe(new Date(`${tomorrow}T00:00:00`).getTime())
      expect(wrapper.get('.group-label').text()).toBe('common.yesterday')
      await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
      expect(wrapper.get('.group-label').text()).toBe('common.thisWeek')
      expect(state.getBrowsingHistory).toHaveBeenCalledTimes(1)
      wrapper.unmount()
      wrapper = undefined
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      wrapper?.unmount()
      vi.useRealTimers()
      vi.unstubAllEnvs()
    }
  })

  it.each(['focus', 'pageshow', 'visibilitychange'])(
    'resyncs history after a clock change on %s without refetching',
    async (event) => {
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
      let wrapper: ReturnType<typeof mountHistory> | undefined
      try {
        vi.setSystemTime(new Date('2026-12-31T18:00:00'))
        state.getBrowsingHistory.mockResolvedValueOnce({
          items: [{ id: 1, post_id: 'post-1', viewed_at: new Date().toISOString() }],
          has_more: false,
        })
        wrapper = mountHistory(false)
        await flushPromises()
        expect(wrapper.get('.group-label').text()).toBe('common.today')

        if (event === 'visibilitychange') {
          hidden.mockReturnValue(true)
          document.dispatchEvent(new Event(event))
          hidden.mockReturnValue(false)
        }
        expect(vi.getTimerCount()).toBe(event === 'visibilitychange' ? 0 : 1)
        vi.setSystemTime(new Date('2027-01-01T00:05:00'))
        const target = event === 'visibilitychange' ? document : window
        target.dispatchEvent(new Event(event))
        target.dispatchEvent(new Event(event))
        await flushPromises()
        expect(wrapper.get('.group-label').text()).toBe('common.yesterday')
        expect(vi.getTimerCount()).toBe(1)
        await vi.advanceTimersByTimeAsync((24 * 60 - 5) * 60 * 1000)
        expect(wrapper.get('.group-label').text()).toBe('common.thisWeek')
        expect(state.getBrowsingHistory).toHaveBeenCalledTimes(1)

        wrapper.unmount()
        wrapper = undefined
        target.dispatchEvent(new Event(event))
        expect(vi.getTimerCount()).toBe(0)
      } finally {
        wrapper?.unmount()
        hidden.mockRestore()
        vi.useRealTimers()
      }
    }
  )

  it('uses the same local day and badge for UTC, offset and unzoned server timestamps', async () => {
    vi.stubEnv('TZ', 'America/New_York')
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-04-14T12:00:00-04:00'))
      state.getBrowsingHistory.mockResolvedValueOnce({
        items: [
          { id: 1, post_id: 'first', created_at: '2026-04-14T02:15:00Z' },
          { id: 2, post_id: 'second', created_at: '2026-04-14T02:15:00' },
          { id: 3, post_id: 'third', created_at: '2026-04-14T11:15:00+09:00' },
          { id: 4, post_id: 'fourth', created_at: '  ', viewed_at: '2026-04-14T02:15:00Z' },
          { id: 5, post_id: 'fifth', created_at: '2026-04-13T22:15:00-0400' },
        ],
        has_more: false,
      })
      const wrapper = mountHistory(false)
      await flushPromises()
      expect(wrapper.findAll('.group-label').map((label) => label.text())).toEqual([
        'common.yesterday',
      ])
      const time = new Date('2026-04-13T22:15:00-04:00').toLocaleTimeString(locale.value, {
        hour: '2-digit',
        minute: '2-digit',
      })
      expect(wrapper.findAll('.card-time').map((badge) => badge.text())).toEqual([
        time,
        time,
        time,
        time,
        time,
      ])
    } finally {
      vi.useRealTimers()
      vi.unstubAllEnvs()
    }
  })

  it('keeps visits with missing or invalid dates clickable without a broken time badge', async () => {
    state.getBrowsingHistory.mockResolvedValueOnce({
      items: [
        { id: 1, post_id: 'first', created_at: 'bad date' },
        { id: 2, post_id: 'second' },
      ],
      has_more: false,
    })
    const wrapper = mountHistory(false)
    await flushPromises()
    expect(wrapper.findAll('.history-card')).toHaveLength(2)
    expect(wrapper.find('.card-time').exists()).toBe(false)
    await wrapper.get('.history-card').trigger('click')
    expect(state.routerPush).toHaveBeenCalledWith('/post/first')
  })

  it('opens author visits without caching them as posts in a mixed history list', async () => {
    const created_at = '2026-04-14T10:00:00Z'
    state.getBrowsingHistory.mockResolvedValueOnce({
      items: [
        { id: 'a', content_type: 'author', content_uuid: 'artist-1', created_at },
        { id: 'b', content_type: 'post', content_uuid: 'post-1', created_at },
      ],
      has_more: false,
    })
    const wrapper = mountHistory(false)
    await flushPromises()
    const artist = wrapper.get('.history-entry:first-child .history-card')
    const post = wrapper.get('.history-entry:last-child .history-card')
    expect(artist.get('h3').text()).toBe('nav.authorDetail')
    expect(artist.get('.post-preview-card__placeholder-label').text()).toBe('nav.authors')
    expect(artist.find('.post-preview-card__placeholder-hint').exists()).toBe(false)
    await artist.trigger('keydown.enter')
    expect(state.routerPush).toHaveBeenCalledExactlyOnceWith('/author/artist-1')
    expect(state.cachePreview).not.toHaveBeenCalled()

    await post.trigger('click')
    expect(state.routerPush).toHaveBeenLastCalledWith('/post/post-1')
    expect(state.cachePreview).toHaveBeenCalledExactlyOnceWith('post-1', null)
  })

  it('keeps the same preview available for retry after a failed navigation', async () => {
    state.routerPush.mockRejectedValueOnce(new Error('Navigation failed'))
    const wrapper = mountHistory(false)
    await flushPromises()
    const card = wrapper.get('.history-card')
    await card.trigger('click')
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith(
      'toast.actionFailed',
      undefined,
      {
        title: 'profile.tabs.history',
      }
    )

    await card.trigger('click')
    await flushPromises()
    expect(state.routerPush).toHaveBeenCalledTimes(2)
    expect(state.routerPush).toHaveBeenLastCalledWith(
      '/post/post-1?mediaId=323e4567-e89b-12d3-a456-426614174000'
    )
    expect(state.toastStore.error).toHaveBeenCalledOnce()
  })

  it.each(['another preview', 'unmount'])(
    'ignores an earlier preview navigation failure after %s',
    async (change) => {
      const pending = Promise.withResolvers<void>()
      state.routerPush.mockReturnValueOnce(pending.promise)
      const wrapper = mountHistory(false)
      await flushPromises()
      await wrapper.get('.history-entry:first-child .history-card').trigger('click')
      expect(state.routerPush).toHaveBeenCalledOnce()
      if (change === 'unmount') wrapper.unmount()
      else await wrapper.get('.history-entry:last-child .history-card').trigger('click')
      pending.reject(new Error('Previous navigation failed'))
      await flushPromises()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('offers a first-page retry when history has not loaded', async () => {
    state.getBrowsingHistory.mockRejectedValueOnce(new Error('Unavailable'))
    const wrapper = mountHistory(false)
    await flushPromises()
    await wrapper.get('.state-indicator--error button').trigger('click')
    await flushPromises()
    expect(state.getBrowsingHistory.mock.calls[1]?.[0]).toEqual({
      limit: 20,
      cursor: null,
      include_preview: true,
    })
    expect(wrapper.findAll('.history-card')).toHaveLength(2)
    expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
  })

  it.each(['first page', 'next page'] as const)(
    'updates a generic %s error after changing language without refetching history',
    async (stage) => {
      if (stage === 'next page') {
        state.getBrowsingHistory.mockResolvedValueOnce(page(1, 'cursor-2'))
      }
      state.getBrowsingHistory.mockRejectedValueOnce(new Error('Unavailable'))
      const wrapper = mountHistory(false)
      await flushPromises()
      if (stage === 'next page') {
        await wrapper.get('.load-more-btn').trigger('click')
        await flushPromises()
      }
      const errorSelector =
        stage === 'first page' ? '.state-indicator__description' : '[role="status"]'
      expect(wrapper.get(errorSelector).text()).toBe('common.error')

      language.value = 'changed'
      await flushPromises()

      expect(wrapper.get(errorSelector).text()).toBe('changed:common.error')
      expect(state.getBrowsingHistory).toHaveBeenCalledTimes(stage === 'first page' ? 1 : 2)
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it.each(['first page', 'next page'] as const)(
    'preserves an API %s error after changing language without refetching history',
    async (stage) => {
      if (stage === 'next page') {
        state.getBrowsingHistory.mockResolvedValueOnce(page(1, 'cursor-2'))
      }
      state.getBrowsingHistory.mockRejectedValueOnce(new ApiError('History unavailable', 503))
      const wrapper = mountHistory(false)
      await flushPromises()
      if (stage === 'next page') {
        await wrapper.get('.load-more-btn').trigger('click')
        await flushPromises()
      }
      const errorSelector =
        stage === 'first page' ? '.state-indicator__description' : '[role="status"]'
      expect(wrapper.get(errorSelector).text()).toBe('History unavailable')

      language.value = 'changed'
      await flushPromises()

      expect(wrapper.get(errorSelector).text()).toBe('History unavailable')
      expect(state.getBrowsingHistory).toHaveBeenCalledTimes(stage === 'first page' ? 1 : 2)
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('keeps the next page available for retry when the first page is empty', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof page>>()
    state.getBrowsingHistory
      .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'cursor-2' })
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(page(2))
    const wrapper = mountHistory(false)
    await flushPromises()

    expect(wrapper.find('.state-indicator--empty').exists()).toBe(false)
    await wrapper.get('.load-more-btn').trigger('click')
    expect(wrapper.get('.load-more-btn').attributes('disabled')).toBeDefined()
    pending.reject(new Error('Unavailable'))
    await flushPromises()
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()

    expect(state.getBrowsingHistory.mock.calls.map(([query]) => query.cursor)).toEqual([
      null,
      'cursor-2',
      'cursor-2',
    ])
    expect(wrapper.get('.history-card').text()).toContain('Page 2')
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
  })

  it('lets a reader clear the history from the standalone profile route', async () => {
    const wrapper = mountHistory(false)
    await flushPromises()

    const clearButton = wrapper
      .findAll('button')
      .find((button) => button.text() === 'profile.clearHistory')
    expect(wrapper.find('.profile-tab-header__title').exists()).toBe(false)
    expect(clearButton).toBeDefined()
    await clearButton!.trigger('click')
    expect(state.clearBrowsingHistory).not.toHaveBeenCalled()
    await wrapper.get('[role="alertdialog"] button:last-child').trigger('click')
    await flushPromises()

    expect(state.clearBrowsingHistory).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.history-groups').exists()).toBe(false)
    expect(state.toastStore.success).toHaveBeenCalledWith('profile.historyCleared')
  })

  it('does not restore a cleared history from an earlier page or summary', async () => {
    const page = Promise.withResolvers<unknown>()
    const stats = Promise.withResolvers<unknown>()
    state.getBrowsingHistory
      .mockResolvedValueOnce({
        items: [{ id: 1, content_uuid: 'post-1', created_at: '2026-04-14T10:00:00Z' }],
        has_more: true,
        next_cursor: 'older-history',
      })
      .mockReturnValueOnce(page.promise)
    state.getStats.mockReturnValueOnce(stats.promise)
    const wrapper = mountHistory(true)
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    expect(state.getBrowsingHistory).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: 'older-history' }),
      expect.any(Object)
    )
    await wrapper.get('.profile-tab-header__actions button').trigger('click')
    await wrapper.get('[role="alertdialog"] button:last-child').trigger('click')
    await flushPromises()
    expect(wrapper.find('.history-groups').exists()).toBe(false)

    page.resolve({
      items: [{ id: 2, content_uuid: 'post-2', created_at: '2026-04-13T10:00:00Z' }],
      has_more: true,
      next_cursor: 'even-older',
    })
    stats.resolve({ history: 42 })
    await flushPromises()

    expect(wrapper.find('.history-groups').exists()).toBe(false)
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
    expect(wrapper.getComponent(ProfileTabHeader).props('count')).toBe(0)
    expect(wrapper.find('.profile-tab-header__count').exists()).toBe(false)
  })

  it('keeps the history visible during clearing and lets the reader retry after failure', async () => {
    const clear = Promise.withResolvers<void>()
    state.clearBrowsingHistory.mockReturnValueOnce(clear.promise)
    const wrapper = mountHistory(true)
    await flushPromises()

    const clearButton = wrapper.get<HTMLButtonElement>('.profile-tab-header__actions button')
    await clearButton.trigger('click')
    await wrapper.get('[role="alertdialog"] button:last-child').trigger('click')
    expect(clearButton.element.disabled).toBe(true)
    expect(wrapper.findAll('.history-card')).toHaveLength(2)

    clear.reject(new Error('synthetic failure'))
    await flushPromises()

    expect(clearButton.element.disabled).toBe(false)
    expect(wrapper.findAll('.history-card')).toHaveLength(2)
    expect(state.toastStore.error).toHaveBeenCalledWith('common.error')
    expect(state.toastStore.success).not.toHaveBeenCalled()

    await clearButton.trigger('click')
    await wrapper.get('[role="alertdialog"] button:last-child').trigger('click')
    await flushPromises()
    expect(state.clearBrowsingHistory).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.history-groups').exists()).toBe(false)
  })
  it('keeps history visible and retries a failed page with its original cursor', async () => {
    const retry = Promise.withResolvers<ReturnType<typeof page>>()
    state.getBrowsingHistory
      .mockResolvedValueOnce(page(1, 'cursor-2'))
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockReturnValueOnce(retry.promise)
    const wrapper = mountHistory(false)
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('.history-card').text()).toContain('Page 1')
    expect(wrapper.get('[role="status"]').text()).toBe('common.error')
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    expect(state.toastStore.error).not.toHaveBeenCalled()
    await wrapper.get('.load-more-btn').trigger('click')
    expect(wrapper.get('[role="status"]').text()).toBe('')
    expect(wrapper.get('.load-more-btn').attributes('disabled')).toBeDefined()
    expect(state.getBrowsingHistory.mock.calls[2]?.[0]).toEqual({
      limit: 20,
      cursor: 'cursor-2',
      include_preview: true,
    })
    retry.resolve(page(2))
    await flushPromises()
    expect(wrapper.findAll('.history-card')).toHaveLength(2)
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
  })

  const historyEntry = { current: '/profile/history', position: 4 }

  it('only deletes the confirmed visit, not another visit to the same post or the post itself', async () => {
    state.getBrowsingHistory.mockResolvedValueOnce({
      items: [firstVisit, earlierVisit],
      has_more: false,
    })
    const wrapper = mountHistory()
    await flushPromises()
    const first = wrapper.get('.history-entry')
    expect(first.get('.remove-history-btn').attributes('aria-label')).toBe(
      'profile.deleteHistoryItem'
    )
    expect(first.get('.history-card').find('button').exists()).toBe(false)
    await first.get('.remove-history-btn').trigger('click')
    await wrapper.get('[role="alertdialog"] button:first-child').trigger('click')
    expect(state.deleteBrowsingHistory).not.toHaveBeenCalled()
    expect(wrapper.findAll('.history-card')).toHaveLength(2)
    state.getStats.mockResolvedValue({ history: 1 })
    await confirmVisit(wrapper)
    expect(state.deleteBrowsingHistory).toHaveBeenCalledExactlyOnceWith(
      firstVisit.id,
      { skipErrorToast: true },
      { id: postId, latest: true }
    )
    expect(state.clearBrowsingHistory).not.toHaveBeenCalled()
    expect(state.clearViewRecords).not.toHaveBeenCalled()
    expect(state.routerPush).not.toHaveBeenCalled()
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('profile.historyItemDeleted')
    expect(
      wrapper.findAll('.history-card').map((card) => card.attributes('data-pagination-id'))
    ).toEqual([earlierVisit.id])
    expect(wrapper.get('.group-count').text()).toBe('1')
    expect(wrapper.get('.profile-tab-header__count').text()).toBe('1')
  })

  it('preserves legacy deduplication for the newer visit when removing an older page', async () => {
    state.getBrowsingHistory
      .mockResolvedValueOnce({ items: [firstVisit], has_more: true, next_cursor: 'older' })
      .mockResolvedValueOnce({
        items: [{ ...earlierVisit, content_uuid: postId.toUpperCase() }],
        has_more: false,
      })
    const wrapper = mountHistory(false)
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()

    await wrapper.findAll('.remove-history-btn')[1]!.trigger('click')
    await wrapper.get('[role="alertdialog"] button:last-child').trigger('click')
    await flushPromises()

    expect(state.deleteBrowsingHistory).toHaveBeenCalledExactlyOnceWith(
      earlierVisit.id,
      { skipErrorToast: true },
      { id: postId.toUpperCase(), latest: false }
    )
    expect(wrapper.findAll('.history-card')).toHaveLength(1)
    expect(wrapper.get('.history-card').attributes('data-pagination-id')).toBe(firstVisit.id)
  })

  it('does not offer removal for a row without a valid history ID', async () => {
    const wrapper = mountHistory(false)
    await flushPromises()
    expect(wrapper.findAll('.history-card')).toHaveLength(2)
    expect(wrapper.find('.remove-history-btn').exists()).toBe(false)
  })

  it('preserves a failed pagination cursor when deleting the only visible author visit', async () => {
    state.getBrowsingHistory
      .mockResolvedValueOnce({
        items: [{ ...firstVisit, content_type: 'author', author_name: 'Lens' }],
        has_more: true,
        next_cursor: 'older',
      })
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ items: [earlierVisit], has_more: false })
    const wrapper = mountHistory(false)
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    await confirmVisit(wrapper)
    expect(state.deleteBrowsingHistory).toHaveBeenCalledExactlyOnceWith(
      firstVisit.id,
      { skipErrorToast: true },
      undefined
    )
    expect(wrapper.find('.state-indicator--empty').exists()).toBe(false)
    expect(wrapper.find('.history-card').exists()).toBe(false)
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getBrowsingHistory.mock.calls.map(([query]) => query.cursor)).toEqual([
      null,
      'older',
      'older',
    ])
    expect(wrapper.get('.history-card').attributes('data-pagination-id')).toBe(earlierVisit.id)
  })

  it('does not bring a deleted visit or its old total back from a late page or summary', async () => {
    const pendingPage = Promise.withResolvers<unknown>()
    const pendingStats = Promise.withResolvers<unknown>()
    state.getStats.mockReturnValueOnce(pendingStats.promise).mockResolvedValue({ history: 1 })
    state.getBrowsingHistory
      .mockResolvedValueOnce({ items: [firstVisit], has_more: true, next_cursor: 'older' })
      .mockReturnValueOnce(pendingPage.promise)
      .mockResolvedValueOnce({ items: [earlierVisit], has_more: false })
    const wrapper = mountHistory()
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await confirmVisit(wrapper)
    expect(state.getBrowsingHistory.mock.calls[1]?.[1].signal.aborted).toBe(true)
    expect(state.getStats.mock.calls[0]?.[0].signal.aborted).toBe(true)
    pendingPage.resolve({ items: [firstVisit], has_more: false })
    pendingStats.resolve({ history: 99 })
    await flushPromises()
    expect(wrapper.get('.profile-tab-header__count').text()).toBe('1')
    expect(wrapper.find('.history-card').exists()).toBe(false)
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getBrowsingHistory.mock.calls[2]?.[0].cursor).toBe('older')
    expect(wrapper.get('.history-card').attributes('data-pagination-id')).toBe(earlierVisit.id)
  })

  it('refreshes a missing visit from the server instead of reporting a successful deletion', async () => {
    state.getBrowsingHistory
      .mockResolvedValueOnce({ items: [firstVisit, earlierVisit], has_more: false })
      .mockResolvedValueOnce({ items: [earlierVisit], has_more: false })
    state.deleteBrowsingHistory.mockRejectedValueOnce(
      Object.assign(new ApiError('Not found', 404), { status: 404 })
    )
    const wrapper = mountHistory(false)
    await flushPromises()
    await confirmVisit(wrapper)
    expect(state.toastStore.error).toHaveBeenCalledOnce()
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(state.getBrowsingHistory).toHaveBeenCalledTimes(2)
    expect(
      wrapper.findAll('.history-card').map((card) => card.attributes('data-pagination-id'))
    ).toEqual([earlierVisit.id])
  })

  it('waits for a confirmed removal when returning via the browser back button', async () => {
    const pending = Promise.withResolvers<void>()
    state.deleteBrowsingHistory.mockReturnValueOnce(pending.promise)
    state.getBrowsingHistory
      .mockResolvedValueOnce({ items: [firstVisit, earlierVisit], has_more: false })
      .mockResolvedValueOnce({ items: [earlierVisit], has_more: false })
    window.history.replaceState(historyEntry, '')
    const wrapper = mountHistory(false)
    await flushPromises()
    await confirmVisit(wrapper)
    await wrapper.findAll('.history-card')[1]!.trigger('click')
    wrapper.unmount()
    window.history.replaceState({ ...historyEntry, forward: '/post/' + postId }, '')
    const reopened = mountHistory(false)
    await flushPromises()
    expect(reopened.find('.history-skeleton').exists()).toBe(true)
    expect(state.getBrowsingHistory).toHaveBeenCalledOnce()
    pending.resolve()
    await flushPromises()
    expect(
      reopened.findAll('.history-card').map((card) => card.attributes('data-pagination-id'))
    ).toEqual([earlierVisit.id])
    expect(state.getBrowsingHistory).toHaveBeenCalledTimes(2)
    expect(state.toastStore.success).not.toHaveBeenCalled()
  })

  async function openPostOnSecondHistoryPage() {
    window.history.replaceState(historyEntry, '')
    state.getBrowsingHistory
      .mockResolvedValueOnce(page(1, 'cursor-2'))
      .mockResolvedValueOnce(page(2, 'cursor-3'))
    const original = mountHistory(false)
    await flushPromises()
    await original.get('.load-more-btn').trigger('click')
    await flushPromises()
    await original.findAll('.history-card')[1]!.trigger('click')
    expect(state.routerPush).toHaveBeenCalledExactlyOnceWith('/post/post-2')
    original.unmount()
  }

  it('restores loaded pages and their cursor history when returning from a post', async () => {
    await openPostOnSecondHistoryPage()
    state.getBrowsingHistory
      .mockResolvedValueOnce(page(3, 'cursor-2'))
      .mockResolvedValueOnce(page(3))
    window.history.replaceState({ ...historyEntry, forward: '/post/post-2' }, '')
    const reopened = mountHistory(false)
    await flushPromises()

    expect(reopened.findAll('h3').map((title) => title.text())).toEqual(['Page 1', 'Page 2'])
    await reopened.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(reopened.findAll('h3').map((title) => title.text())).toEqual(['Page 1', 'Page 2'])
    expect(reopened.get('.load-more-btn').text()).toContain('common.retry')
    await reopened.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(reopened.findAll('h3').map((title) => title.text())).toEqual([
      'Page 1',
      'Page 2',
      'Page 3',
    ])
    expect(state.getBrowsingHistory.mock.calls.map(([query]) => query.cursor)).toEqual([
      null,
      'cursor-2',
      'cursor-3',
      'cursor-3',
    ])
    expect(reopened.find('.load-more-section').exists()).toBe(false)
  })

  it.each(['new entry', 'new session', 'different page size'] as const)(
    'loads fresh history when reopened with a %s',
    async (entry) => {
      await openPostOnSecondHistoryPage()
      state.getBrowsingHistory.mockResolvedValueOnce(page(3))
      window.history.replaceState(
        { ...historyEntry, position: entry === 'new entry' ? 6 : 4, forward: '/post/post-2' },
        ''
      )
      if (entry === 'new session') transitionAuthSessionScope('account-a')
      if (entry === 'different page size') pageSize.value = 30
      const reopened = mountHistory(false)
      await flushPromises()

      expect(reopened.findAll('h3').map((title) => title.text())).toEqual(['Page 3'])
      expect(state.getBrowsingHistory.mock.calls[2]?.[0]).toMatchObject({
        cursor: null,
        limit: pageSize.value,
      })
    }
  )

  it('retries a malformed history page without skipping or consuming its cursor', async () => {
    state.getBrowsingHistory
      .mockResolvedValueOnce(page(1, 'cursor-2'))
      .mockResolvedValueOnce({ items: null, has_more: true, next_cursor: 'cursor-3' })
      .mockResolvedValueOnce(page(2, 'cursor-3'))
      .mockResolvedValueOnce(page(3))
    const wrapper = mountHistory(false)
    await flushPromises()

    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('.history-card').text()).toContain('Page 1')
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')

    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getBrowsingHistory.mock.calls.map(([query]) => query.cursor)).toEqual([
      null,
      'cursor-2',
      'cursor-2',
      'cursor-3',
    ])
    expect(wrapper.findAll('.history-card')).toHaveLength(3)
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
  })

  it('keeps history and pagination when a page size refresh omits items', async () => {
    state.getBrowsingHistory
      .mockResolvedValueOnce(page(1, 'cursor-2'))
      .mockResolvedValueOnce({ has_more: false })
      .mockResolvedValueOnce(page(2))
    const wrapper = mountHistory(false)
    await flushPromises()

    pageSize.value = 30
    await flushPromises()
    expect(wrapper.get('.history-card').text()).toContain('Page 1')
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getBrowsingHistory.mock.calls[2]?.[0]?.cursor).toBe('cursor-2')
    expect(wrapper.findAll('.history-card')).toHaveLength(2)
  })

  it('ignores a repeated browsing cursor and deduplicates visits by history record on retry', async () => {
    state.getBrowsingHistory
      .mockResolvedValueOnce(page(1, 'cursor-2'))
      .mockResolvedValueOnce(page(3, 'cursor-2'))
      .mockResolvedValueOnce({
        ...page(2),
        items: [...page(1).items, ...page(2).items, ...page(2).items],
      })
    const wrapper = mountHistory(false)
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.history-card')).toHaveLength(1)
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')

    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getBrowsingHistory.mock.calls[2]?.[0]?.cursor).toBe('cursor-2')
    expect(wrapper.findAll('.history-card')).toHaveLength(2)
    expect(wrapper.text()).toContain('Page 2')
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
  })

  it.each(['stats', 'summary'] as const)(
    'updates the loaded count during pagination when %s is unavailable',
    async (failure) => {
      state.getBrowsingHistory
        .mockResolvedValueOnce(page(1, 'next-page'))
        .mockResolvedValueOnce(page(2))
      if (failure === 'stats') state.getStats.mockRejectedValueOnce(new Error('Unavailable'))
      else {
        state.getStats.mockResolvedValueOnce({ history: null })
        state.getSummary.mockRejectedValueOnce(new Error('Unavailable'))
      }
      const wrapper = mountHistory()
      await flushPromises()
      expect(wrapper.get('.profile-tab-header__count').text()).toBe('1')

      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()

      expect(wrapper.findAll('.history-card')).toHaveLength(2)
      expect(wrapper.get('.profile-tab-header__count').text()).toBe('2')
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('keeps the prior cursor when a change of page size fails', async () => {
    const refresh = Promise.withResolvers<ReturnType<typeof page>>()
    state.getBrowsingHistory
      .mockResolvedValueOnce(page(1, 'cursor-2'))
      .mockReturnValueOnce(refresh.promise)
      .mockResolvedValueOnce(page(2))
    const wrapper = mountHistory(false)
    await flushPromises()
    pageSize.value = 30
    await flushPromises()
    expect(wrapper.get('.load-more-btn').attributes('disabled')).toBeDefined()
    refresh.reject(new Error('Refresh failed'))
    await flushPromises()
    expect(wrapper.get('.history-card').text()).toContain('Page 1')
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getBrowsingHistory.mock.calls[2]?.[0]).toEqual({
      limit: 30,
      cursor: 'cursor-2',
      include_preview: true,
    })
    expect(wrapper.findAll('.history-card')).toHaveLength(2)
  })

  it('lets the routed page clear history only after confirmation without duplicating its title', async () => {
    const wrapper = mountHistory(false)
    expect(wrapper.find('.profile-tab-header__title').exists()).toBe(false)
    await flushPromises()
    expect(wrapper.find('h2').exists()).toBe(false)
    expect(wrapper.find('.profile-tab-header__count').exists()).toBe(false)
    const clear = wrapper.get('.profile-tab-header__actions button')
    expect(clear.text()).toBe('profile.clearHistory')
    await clear.trigger('click')
    expect(wrapper.get('[role="alertdialog"]').text()).toContain('profile.confirmClearHistory')
    await wrapper.get('[role="alertdialog"] button:first-child').trigger('click')
    expect(state.clearBrowsingHistory).not.toHaveBeenCalled()
    expect(state.clearViewRecords).not.toHaveBeenCalled()
    expect(wrapper.findAll('.history-card')).toHaveLength(2)
    await clear.trigger('click')
    await wrapper.get('[role="alertdialog"] button:last-child').trigger('click')
    await flushPromises()
    expect(state.clearBrowsingHistory).toHaveBeenCalledExactlyOnceWith({ skipErrorToast: true })
    expect(state.clearViewRecords).toHaveBeenCalledExactlyOnceWith('account-a')
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('profile.historyCleared')
    expect(wrapper.get('.state-indicator--empty').text()).toContain('profile.noHistory')
    expect(wrapper.find('.profile-tab-header').exists()).toBe(false)
  })

  it('blocks repeated clear requests and keeps the list available for retry on failure', async () => {
    const pendingClear = Promise.withResolvers<void>()
    state.clearBrowsingHistory.mockReturnValueOnce(pendingClear.promise)
    const wrapper = mountHistory()
    await flushPromises()
    expect(wrapper.get('h2').text()).toBe('profile.tabs.history')
    expect(wrapper.get('.profile-tab-header__count').text()).toBe('2')
    const clear = wrapper.get('.profile-tab-header__actions button')
    await clear.trigger('click')
    const confirm = wrapper.get('[role="alertdialog"] button:last-child')
    await Promise.all([confirm.trigger('click'), confirm.trigger('click')])
    expect(state.clearBrowsingHistory).toHaveBeenCalledOnce()
    expect(clear.attributes('aria-busy')).toBe('true')
    expect(clear.attributes('disabled')).toBeDefined()
    await clear.trigger('click')
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
    pendingClear.reject(new Error('Clear failed'))
    await flushPromises()
    expect(state.clearViewRecords).not.toHaveBeenCalled()
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
    expect(wrapper.findAll('.history-card')).toHaveLength(2)
    expect(clear.attributes('disabled')).toBeUndefined()
    await clear.trigger('click')
    await wrapper.get('[role="alertdialog"] button:last-child').trigger('click')
    await flushPromises()
    expect(state.clearBrowsingHistory).toHaveBeenCalledTimes(2)
    expect(state.clearViewRecords).toHaveBeenCalledExactlyOnceWith('account-a')
    expect(wrapper.findAll('.history-card')).toHaveLength(0)
  })

  it.each([
    ['empty', { items: [], has_more: true, next_cursor: 'cursor-2' }],
    ['populated', page(1, 'cursor-2')],
  ] as const)(
    'allows a confirmed clear after failed pagination (first page: %s)',
    async (_, firstPage) => {
      state.getBrowsingHistory
        .mockResolvedValueOnce(firstPage)
        .mockRejectedValueOnce(new Error('Unavailable'))
      state.clearBrowsingHistory.mockResolvedValueOnce(undefined)
      const wrapper = mountHistory(false)
      await flushPromises()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(wrapper.get('[role="status"]').text()).toBe('common.error')
      expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')

      await wrapper.get('.profile-tab-header__actions button').trigger('click')
      expect(state.clearBrowsingHistory).not.toHaveBeenCalled()
      await wrapper.get('[role="alertdialog"] button:last-child').trigger('click')
      await flushPromises()
      language.value = 'changed'
      await flushPromises()

      expect(wrapper.findAll('.history-card')).toHaveLength(0)
      expect(wrapper.find('.profile-tab-header').exists()).toBe(false)
      expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
      expect(wrapper.find('.load-more-section').exists()).toBe(false)
      expect(wrapper.get('.state-indicator--empty').text()).toContain('profile.noHistory')
      expect(state.clearBrowsingHistory).toHaveBeenCalledOnce()
      expect(state.clearViewRecords).toHaveBeenCalledExactlyOnceWith('account-a')
      expect(state.getBrowsingHistory).toHaveBeenCalledTimes(2)
    }
  )

  it('does not restore the old total when a pending summary finishes after history was cleared', async () => {
    const pendingStats = Promise.withResolvers<{ history: number }>()
    state.getStats.mockReturnValueOnce(pendingStats.promise)
    state.clearBrowsingHistory.mockResolvedValue(undefined)

    const wrapper = mountHistory()

    await flushPromises()
    const summarySignal = state.getStats.mock.calls[0]?.[0]?.signal as AbortSignal | undefined

    await wrapper.get('.profile-tab-header__actions button').trigger('click')
    await wrapper.get('[role="alertdialog"] button:last-child').trigger('click')
    await flushPromises()
    pendingStats.resolve({ history: 2 })
    await flushPromises()

    expect(state.clearBrowsingHistory).toHaveBeenCalledOnce()
    expect(wrapper.find('.profile-tab-header__count').exists()).toBe(false)
    expect(summarySignal?.aborted).toBe(true)
    wrapper.unmount()
  })

  it('does not append an in-flight history page after clearing browsing history', async () => {
    const pendingPage = Promise.withResolvers<ReturnType<typeof page>>()
    state.getBrowsingHistory
      .mockResolvedValueOnce(page(1, 'cursor-2'))
      .mockReturnValueOnce(pendingPage.promise)
    state.clearBrowsingHistory.mockResolvedValue(undefined)

    const wrapper = mountHistory()

    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    const pageSignal = state.getBrowsingHistory.mock.calls[1]?.[1]?.signal as
      AbortSignal | undefined

    await wrapper.get('.profile-tab-header__actions button').trigger('click')
    await wrapper.get('[role="alertdialog"] button:last-child').trigger('click')
    await flushPromises()
    pendingPage.resolve(page(2))
    await flushPromises()

    expect(wrapper.findAll('.history-card')).toHaveLength(0)
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
    expect(wrapper.find('.profile-tab-header__count').exists()).toBe(false)
    expect(pageSignal?.aborted).toBe(true)
    wrapper.unmount()
  })

  async function leaveDuringClear() {
    const pendingClear = Promise.withResolvers<void>()
    state.clearBrowsingHistory.mockReturnValueOnce(pendingClear.promise)
    const wrapper = mountHistory(false)
    await flushPromises()
    await wrapper.get('.profile-tab-header__actions button').trigger('click')
    await wrapper.get('[role="alertdialog"] button:last-child').trigger('click')
    wrapper.unmount()
    return pendingClear
  }

  it.each(['resolve', 'reject'] as const)(
    'waits for the previous history clear to %s before loading a reopened tab',
    async (completion) => {
      state.getBrowsingHistory.mockResolvedValue(page(1, 'cursor-2'))
      const pendingClear = await leaveDuringClear()
      const reopened = mountHistory(false)
      await flushPromises()
      const waiting = reopened.find('.history-skeleton').exists()

      if (completion === 'resolve') {
        state.getBrowsingHistory.mockResolvedValue({
          items: [],
          has_more: false,
          next_cursor: null,
        })
        state.getStats.mockResolvedValue({ history: 0 })
        pendingClear.resolve()
      } else {
        pendingClear.reject(new Error('Clear failed after leaving'))
      }
      await flushPromises()

      expect(waiting).toBe(true)
      expect(state.getBrowsingHistory).toHaveBeenCalledTimes(2)
      expect(reopened.find('.history-card').exists()).toBe(completion === 'reject')
      expect(reopened.find('.load-more-section').exists()).toBe(completion === 'reject')
      expect(reopened.find('.state-indicator--empty').exists()).toBe(completion === 'resolve')
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('only requests the latest page size after waiting for a history clear', async () => {
    const pendingClear = await leaveDuringClear()
    mountHistory(false)
    await flushPromises()
    pageSize.value = 30
    await flushPromises()
    expect(state.getBrowsingHistory).toHaveBeenCalledOnce()

    pendingClear.resolve()
    await flushPromises()
    expect(state.getBrowsingHistory).toHaveBeenCalledTimes(2)
    expect(state.getBrowsingHistory.mock.calls[1]?.[0]).toEqual({
      limit: 30,
      cursor: null,
      include_preview: true,
    })
  })

  it('does not resume an abandoned history load or block the next session during a clear', async () => {
    const pendingClear = await leaveDuringClear()
    const abandoned = mountHistory(false)
    await flushPromises()
    abandoned.unmount()
    transitionAuthSessionScope('account-b')
    state.getBrowsingHistory.mockResolvedValue(page(7))
    const current = mountHistory(false)
    await flushPromises()
    expect(current.get('.history-card').text()).toContain('Page 7')

    pendingClear.resolve()
    await flushPromises()
    expect(state.getBrowsingHistory).toHaveBeenCalledTimes(2)
    expect(current.get('.history-card').text()).toContain('Page 7')
  })

  it.each(['resolve', 'reject'] as const)(
    'suppresses history-clear feedback when the request %ss after unmount',
    async (completion) => {
      const pendingClear = await leaveDuringClear()
      transitionAuthSessionScope('account-b')

      if (completion === 'resolve') pendingClear.resolve()
      else pendingClear.reject(new Error('Clear failed after leaving'))
      await flushPromises()

      expect(state.clearViewRecords.mock.calls).toEqual(
        completion === 'resolve' ? [['account-a']] : []
      )
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )
})
