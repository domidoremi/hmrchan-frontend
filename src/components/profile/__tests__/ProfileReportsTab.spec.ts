import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive, ref } from 'vue'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { reportService } from '@/api/reportService'
import { normalizeReportsSummaryCount } from '@/api/summaryCounts'

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => ({
  authStore: { user: { id: 'account-a' } as { id: string } | null },
  getMyReports: vi.fn<typeof reportService.getMyReports>(),
  getSummary: vi.fn<typeof reportService.getSummary>(),
  toastError: vi.fn(),
}))

const pageSize = ref(20)
const language = ref('')

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => (language.value ? `${language.value}:${key}` : key),
    te: (key: string) => key.startsWith('profile.report') || key.startsWith('comment.reportReason'),
  }),
}))

vi.mock('@/api', () => {
  class MockApiError extends Error {}

  return {
    ApiError: MockApiError,
    reportService: {
      getMyReports: state.getMyReports,
      getSummary: state.getSummary,
    },
  }
})

vi.mock('@/api/summaryCounts', { spy: true })

vi.mock('@/stores', () => {
  state.authStore = reactive(state.authStore)
  return { useAuthStore: () => state.authStore, useToastStore: () => ({ error: state.toastError }) }
})

vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSize,
}))

vi.mock('@/utils/date', () => ({
  formatRelativeTime: vi.fn((value: string | null | undefined) => `relative:${value ?? 'none'}`),
}))

vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: {
    props: ['variant', 'description'],
    emits: ['action'],
    template:
      '<button type="button" class="state-indicator-stub" :data-variant="variant" :data-description="description" @click="$emit(\'action\')" />',
  },
}))

vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: {
    template: '<div class="skeleton-stub" />',
  },
}))

import { ApiError } from '@/api'
import ProfileReportsTab from '../ProfileReportsTab.vue'

describe('ProfileReportsTab', () => {
  function reportPage(id: string, cursor: string | null = null) {
    return {
      items: [
        {
          id,
          target_type: 'comment' as const,
          target_id: 'comment-1',
          reason: 'spam',
          created_at: '2026-04-14T07:00:00.000Z',
        },
      ],
      has_more: cursor !== null,
      next_cursor: cursor,
    }
  }

  beforeEach(() => {
    state.authStore.user = { id: 'account-a' }
    transitionAuthSessionScope('account-a')
    pageSize.value = 20
    language.value = ''
    state.getMyReports.mockReset()
    state.getSummary.mockReset()
    state.toastError.mockClear()
    vi.mocked(normalizeReportsSummaryCount).mockClear()
  })

  it('renders report records with translated status and reason labels plus summary count', async () => {
    state.getMyReports.mockResolvedValue({
      items: [
        {
          id: 'report-1',
          target_type: 'comment',
          target_id: 'comment-1',
          reason: 'spam',
          status: 'resolved',
          description: null,
          created_at: '2026-04-14T07:00:00.000Z',
          updated_at: '2026-04-14T08:00:00.000Z',
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ reports_count: 7 })

    const wrapper = mount(ProfileReportsTab, {
      props: {
        showHeader: true,
      },
      global: {
        mocks: {
          $t: (key: string) => key,
        },
      },
    })

    await flushPromises()

    expect(wrapper.text()).toContain('profile.tabs.reports')
    expect(wrapper.text()).toContain('7')
    expect(wrapper.text()).toContain('profile.reportTargetTypes.comment')
    expect(wrapper.text()).toContain('profile.reportStatuses.resolved')
    expect(wrapper.text()).toContain('comment.reportReason.spam')
    expect(wrapper.text()).toContain('profile.reportDescriptionEmpty')
    expect(wrapper.text()).toContain('profile.reportIdLabel #report-1')
  })

  it('shows an error state and retries the page fetch when the retry action is clicked', async () => {
    state.getMyReports.mockRejectedValueOnce(new Error('reports-down')).mockResolvedValueOnce({
      items: [],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ reports_count: 0 })

    const wrapper = mount(ProfileReportsTab, {
      props: {
        showHeader: false,
      },
      global: {
        mocks: {
          $t: (key: string) => key,
        },
      },
    })

    await flushPromises()
    expect(wrapper.get('.state-indicator-stub').attributes('data-variant')).toBe('error')

    await wrapper.get('.state-indicator-stub').trigger('click')
    await flushPromises()

    expect(state.getMyReports).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.state-indicator-stub').attributes('data-variant')).toBe('empty')
  })

  it.each(['first page', 'next page'])(
    'updates a generic %s error after changing language without refetching',
    async (page) => {
      if (page === 'next page')
        state.getMyReports.mockResolvedValueOnce(reportPage('report-1', 'page-2'))
      state.getMyReports.mockRejectedValueOnce(new Error('Reports unavailable'))
      state.getSummary.mockResolvedValue({ reports_count: 2 })
      const wrapper = mount(ProfileReportsTab, {
        global: { mocks: { $t: (key: string) => key } },
      })
      await flushPromises()
      if (page === 'next page') {
        await wrapper.get('.load-more-btn').trigger('click')
        await flushPromises()
      }
      const errorText = () =>
        page === 'first page'
          ? wrapper.get('.state-indicator-stub').attributes('data-description')
          : wrapper.get('[role="status"]').text()
      expect(errorText()).toBe('common.error')

      language.value = 'changed'
      await flushPromises()

      expect(errorText()).toBe('changed:common.error')
      expect(state.getMyReports).toHaveBeenCalledTimes(page === 'first page' ? 1 : 2)
      expect(state.toastError).not.toHaveBeenCalled()
    }
  )

  it('preserves a server error message after changing language', async () => {
    state.getMyReports.mockRejectedValueOnce(new ApiError('Reports unavailable', 503))
    const wrapper = mount(ProfileReportsTab, {
      global: { mocks: { $t: (key: string) => key } },
    })
    await flushPromises()

    language.value = 'changed'
    await flushPromises()

    expect(wrapper.get('.state-indicator-stub').attributes('data-description')).toBe(
      'Reports unavailable'
    )
    expect(state.getMyReports).toHaveBeenCalledOnce()
  })

  it('keeps reports and the failed cursor available for a visible pagination retry', async () => {
    state.getMyReports
      .mockResolvedValueOnce(reportPage('report-1', 'page-2'))
      .mockRejectedValueOnce(new Error('Page unavailable'))
      .mockResolvedValueOnce(reportPage('report-2'))
    state.getSummary.mockResolvedValue({ reports_count: 2 })
    const wrapper = mount(ProfileReportsTab, {
      global: { mocks: { $t: (key: string) => key } },
    })
    await flushPromises()
    expect(wrapper.findAll('.report-card')).toHaveLength(1)

    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.report-card')).toHaveLength(1)
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    expect(wrapper.get('[role="status"]').text()).toBe('common.error')
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    expect(state.toastError).not.toHaveBeenCalled()
    expect(state.getMyReports.mock.calls[1]?.[0]).toEqual({ limit: 20, cursor: 'page-2' })

    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getMyReports.mock.calls[2]?.[0]).toEqual({ limit: 20, cursor: 'page-2' })
    expect(wrapper.findAll('.report-card')).toHaveLength(2)
    expect(wrapper.text()).not.toContain('common.error')
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
  })

  it('retries from the same cursor after an empty first page', async () => {
    state.getMyReports
      .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'page-2' })
      .mockRejectedValueOnce(new Error('Page unavailable'))
      .mockResolvedValueOnce(reportPage('report-2'))
    state.getSummary.mockResolvedValue({ reports_count: 1 })
    const wrapper = mount(ProfileReportsTab, {
      global: { mocks: { $t: (key: string) => key } },
    })
    await flushPromises()
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)

    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getMyReports.mock.calls.map(([query]) => query?.cursor)).toEqual([
      null,
      'page-2',
      'page-2',
    ])
    expect(wrapper.get('.report-card').text()).toContain('#report-2')
    expect(state.getSummary).toHaveBeenCalledOnce()
  })

  it.each([null, '   ', 'page-2'])(
    'rejects an unusable report cursor %j before adding records and allows retry',
    async (next_cursor) => {
      state.getMyReports
        .mockResolvedValueOnce(reportPage('report-1', 'page-2'))
        .mockResolvedValueOnce(reportPage('report-2', 'page-3'))
        .mockResolvedValueOnce({ ...reportPage('invalid'), has_more: true, next_cursor })
        .mockResolvedValueOnce(reportPage('report-3'))
      state.getSummary.mockResolvedValue({ reports_count: 3 })
      const wrapper = mount(ProfileReportsTab, {
        global: { mocks: { $t: (key: string) => key } },
      })
      await flushPromises()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(wrapper.findAll('.report-card')).toHaveLength(2)
      expect(wrapper.text()).not.toContain('#invalid')
      expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')

      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(state.getMyReports.mock.calls[3]?.[0]?.cursor).toBe('page-3')
      expect(wrapper.findAll('.report-card')).toHaveLength(3)
      expect(wrapper.text()).toContain('#report-3')
      expect(wrapper.find('.load-more-section').exists()).toBe(false)
    }
  )

  it('keeps the first report for each ID within and across pages', async () => {
    const first = reportPage('report-1', 'page-2')
    const second = reportPage('report-2')
    const duplicates = first.items.map((report) => ({ ...report, description: 'Duplicate report' }))
    state.getMyReports
      .mockResolvedValueOnce({ ...first, items: [...first.items, ...duplicates] })
      .mockResolvedValueOnce({
        ...second,
        items: [...duplicates, ...second.items, ...second.items],
      })
    state.getSummary.mockResolvedValue({ reports_count: 2 })
    const wrapper = mount(ProfileReportsTab, {
      global: { mocks: { $t: (key: string) => key } },
    })
    await flushPromises()
    expect(wrapper.findAll('.report-card')).toHaveLength(1)
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.report-card')).toHaveLength(2)
    expect(wrapper.text()).not.toContain('Duplicate report')
    expect(wrapper.text()).toContain('#report-2')
  })

  it('continues from the previous cursor when refreshing the page size fails', async () => {
    const refresh = Promise.withResolvers<ReturnType<typeof reportPage>>()
    const summary = Promise.withResolvers<Record<string, unknown>>()
    state.getMyReports
      .mockResolvedValueOnce(reportPage('report-1', 'page-2'))
      .mockReturnValueOnce(refresh.promise)
      .mockResolvedValueOnce(reportPage('report-2'))
    state.getSummary.mockReturnValueOnce(summary.promise)
    const wrapper = mount(ProfileReportsTab, {
      global: { mocks: { $t: (key: string) => key } },
    })
    await flushPromises()

    pageSize.value = 30
    await flushPromises()
    expect(wrapper.get('.load-more-btn').attributes('disabled')).toBeDefined()
    refresh.reject(new Error('Refresh failed'))
    summary.resolve({ reports_count: 2 })
    await flushPromises()
    expect(state.toastError).toHaveBeenCalledExactlyOnceWith('common.error')
    expect(wrapper.get('.report-card').text()).toContain('#report-1')
    expect(wrapper.get('.item-count').text()).toBe('2')
    expect(wrapper.get('.load-more-btn').text()).toContain('common.loadMore')

    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getMyReports.mock.calls[2]?.[0]).toEqual({ limit: 30, cursor: 'page-2' })
    expect(wrapper.findAll('.report-card')).toHaveLength(2)
  })

  it('uses the current list length while a new summary is pending or unavailable', async () => {
    const summary = Promise.withResolvers<Record<string, unknown>>()
    state.getMyReports
      .mockResolvedValueOnce(reportPage('old'))
      .mockResolvedValueOnce(reportPage('new', 'page-2'))
      .mockResolvedValueOnce(reportPage('next'))
    state.getSummary
      .mockResolvedValueOnce({ reports_count: 8 })
      .mockReturnValueOnce(summary.promise)
    const wrapper = mount(ProfileReportsTab, {
      global: { mocks: { $t: (key: string) => key } },
    })
    await flushPromises()
    expect(wrapper.get('.item-count').text()).toBe('8')

    pageSize.value = 30
    await flushPromises()
    expect(wrapper.get('.report-card').text()).toContain('#new')
    expect(wrapper.get('.item-count').text()).toBe('1')
    expect(wrapper.find('.progress-value').exists()).toBe(false)
    summary.reject(new Error('Summary unavailable'))
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('.item-count').text()).toBe('2')
  })

  it.each(['resolve', 'reject'] as const)(
    'keeps the newer summary when an obsolete request later %ss',
    async (completion) => {
      const older = Promise.withResolvers<Record<string, unknown>>()
      state.getMyReports.mockResolvedValue(reportPage('report-1'))
      state.getSummary
        .mockReturnValueOnce(older.promise)
        .mockResolvedValueOnce({ reports_count: 8 })
      const wrapper = mount(ProfileReportsTab, {
        global: { mocks: { $t: (key: string) => key } },
      })
      await flushPromises()
      expect(state.getSummary).toHaveBeenCalledOnce()
      const olderSignal = state.getSummary.mock.calls[0]?.[0]?.signal

      pageSize.value = 30
      await flushPromises()
      expect(state.getSummary).toHaveBeenCalledTimes(2)
      expect(olderSignal?.aborted).toBe(true)
      expect(wrapper.get('.item-count').text()).toBe('8')

      if (completion === 'resolve') older.resolve({ reports_count: 99 })
      else older.reject(new Error('Old summary failed'))
      await flushPromises()
      expect(wrapper.get('.item-count').text()).toBe('8')
    }
  )

  it('aborts the pending summary when the tab unmounts', async () => {
    const pending = Promise.withResolvers<Record<string, unknown>>()
    state.getMyReports.mockResolvedValue({ items: [], has_more: false, next_cursor: null })
    state.getSummary.mockReturnValueOnce(pending.promise)
    const wrapper = mount(ProfileReportsTab, {
      global: { mocks: { $t: (key: string) => key } },
    })
    await flushPromises()
    const signal = state.getSummary.mock.calls[0]?.[0]?.signal

    wrapper.unmount()

    expect(signal?.aborted).toBe(true)
    pending.resolve({ reports_count: 99 })
    await flushPromises()
    expect(state.getSummary).toHaveBeenCalledOnce()
    expect(normalizeReportsSummaryCount).not.toHaveBeenCalled()
  })
})
