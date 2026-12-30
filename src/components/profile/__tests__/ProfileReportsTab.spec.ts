import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CursorCollectionResponse, RequestConfig } from '@/api/client'
import type { ReportItem } from '@/api/reportService'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

enableAutoUnmount(afterEach)

type ReportsSummary = { reports?: number | null }
type ReportsPage = CursorCollectionResponse<ReportItem>

const pageSize = ref(20)

const state = vi.hoisted(() => ({
  getMyReports: vi.fn(),
  getSummary: vi.fn<(config?: RequestConfig) => Promise<ReportsSummary>>(),
  authStore: { user: null as null | { id: string } },
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    te: (key: string) => key.startsWith('profile.report') || key.startsWith('comment.reportReason'),
  }),
}))

vi.mock('@/stores', () => ({
  useAuthStore: () => state.authStore,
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

vi.mock('@/api/summaryCounts', () => ({
  normalizeReportsSummaryCount: vi.fn(
    (value: { reports?: number | null }) => value.reports ?? null
  ),
}))

vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSize,
}))

vi.mock('@/utils/date', () => ({
  formatRelativeTime: vi.fn((value: string | null | undefined) => `relative:${value ?? 'none'}`),
}))

vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: {
    props: ['total', 'loading', 'errorMessage'],
    emits: ['load-more'],
    template:
      '<button type="button" class="load-more-section-stub" :data-total="total" :disabled="loading" :data-error="errorMessage" @click="$emit(\'load-more\')" />',
  },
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

import ProfileReportsTab from '../ProfileReportsTab.vue'

function reportPage(id: string): ReportsPage {
  return {
    items: [
      {
        id,
        target_type: 'comment',
        target_id: `comment-${id}`,
        reason: 'spam',
        created_at: '2026-04-14T07:00:00.000Z',
      },
    ],
    has_more: true,
    next_cursor: `${id}-next`,
  }
}

function mountReportsTab() {
  return mount(ProfileReportsTab, {
    props: { showHeader: false },
    global: { mocks: { $t: (key: string) => key } },
  })
}

function publishedState(wrapper: ReturnType<typeof mountReportsTab>) {
  const reports: ReportItem[] = Reflect.get(wrapper.vm, 'reports')
  return {
    reports: reports.map((report) => report.id),
    total: Reflect.get(wrapper.vm, 'total') as unknown,
    error: Reflect.get(wrapper.vm, 'error') as unknown,
    cursor: Reflect.get(wrapper.vm, 'nextCursor') as unknown,
    hasMore: Reflect.get(wrapper.vm, 'hasMore') as unknown,
    loading: Reflect.get(wrapper.vm, 'isLoading') as unknown,
    loadingMore: Reflect.get(wrapper.vm, 'isLoadingMore') as unknown,
  }
}

describe('ProfileReportsTab', () => {
  beforeEach(() => {
    pageSize.value = 20
    state.getMyReports.mockReset()
    state.getSummary.mockReset()
    state.authStore = reactive({ user: { id: 'self-user' } })
    transitionAuthSessionScope('self-user')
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
    state.getSummary.mockResolvedValue({ reports: 7 })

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
    state.getSummary.mockResolvedValue({ reports: 0 })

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

  it('keeps an empty first page open for later reports and pagination retries', async () => {
    state.getMyReports
      .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'second' })
      .mockRejectedValueOnce(new Error('Page unavailable'))
      .mockResolvedValueOnce({ ...reportPage('later'), has_more: false, next_cursor: null })
    const wrapper = mountReportsTab()
    await flushPromises()
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    const button = wrapper.get('.load-more-section-stub')
    await button.trigger('click')
    await flushPromises()
    expect(button.attributes('data-error')).toBe('journal.browse.moreRetryHint')
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    await button.trigger('click')
    await flushPromises()
    expect(wrapper.get('.report-meta').text()).toContain('#later')
    expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
  })

  it('keeps the reports visible and retries a failed page from its cursor', async () => {
    const retry = Promise.withResolvers<ReportsPage>()
    state.getMyReports
      .mockResolvedValueOnce(reportPage('initial'))
      .mockRejectedValueOnce(new Error('Page failed'))
      .mockReturnValueOnce(retry.promise)
    state.getSummary.mockResolvedValue({ reports: 12 })
    const wrapper = mountReportsTab()
    await flushPromises()

    const button = wrapper.get('.load-more-section-stub')
    await button.trigger('click')
    await flushPromises()
    expect(wrapper.get('.report-meta').text()).toContain('#initial')
    expect(button.attributes('data-error')).toBe('journal.browse.moreRetryHint')
    expect(button.attributes('disabled')).toBeUndefined()

    await button.trigger('click')
    expect(button.attributes('data-error')).toBeUndefined()
    expect(button.attributes('disabled')).toBe('')
    expect(state.getMyReports.mock.calls.slice(1).map(([options]) => options)).toEqual([
      { limit: 20, cursor: 'initial-next' },
      { limit: 20, cursor: 'initial-next' },
    ])
    retry.resolve(reportPage('appended'))
    await flushPromises()
    expect(wrapper.findAll('.report-meta').map((item) => item.text())).toEqual([
      'profile.reportIdLabel #initial',
      'profile.reportIdLabel #appended',
    ])
    expect(button.attributes('data-error')).toBeUndefined()
  })

  it('continues from the loaded cursor with the new page size after a failed refresh', async () => {
    const refresh = Promise.withResolvers<ReportsPage>()
    state.getMyReports
      .mockResolvedValueOnce(reportPage('initial'))
      .mockReturnValueOnce(refresh.promise)
      .mockResolvedValueOnce(reportPage('appended'))
    state.getSummary.mockResolvedValue({ reports: 12 })
    const wrapper = mountReportsTab()
    await flushPromises()

    pageSize.value = 30
    await nextTick()
    expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
    refresh.reject(new Error('Refresh failed'))
    await flushPromises()
    expect(wrapper.get('.report-meta').text()).toContain('#initial')
    expect(wrapper.get('.load-more-section-stub').attributes('data-error')).toBeUndefined()

    await wrapper.get('.load-more-section-stub').trigger('click')
    await flushPromises()
    expect(state.getMyReports.mock.calls.map(([options]) => options)).toEqual([
      { limit: 20, cursor: null },
      { limit: 30, cursor: null },
      { limit: 30, cursor: 'initial-next' },
    ])
    expect(wrapper.findAll('.report-meta').map((item) => item.text())).toEqual([
      'profile.reportIdLabel #initial',
      'profile.reportIdLabel #appended',
    ])
  })

  describe('session changes', () => {
    beforeEach(() => {
      state.getMyReports.mockResolvedValue(reportPage('initial'))
      state.getSummary.mockResolvedValue({ reports: 12 })
    })

    function changeSession(
      transition: 'another account' | 'same account session' | 'account only'
    ) {
      const owner = transition === 'same account session' ? 'self-user' : 'another-user'
      if (transition !== 'account only') transitionAuthSessionScope(owner)
      state.authStore.user = { id: owner }
    }

    describe.each(['another account', 'same account session'] as const)(
      'after %s',
      (transition) => {
        it('clears reports, count, error and pagination before loading the current account', async () => {
          const wrapper = mountReportsTab()
          await flushPromises()
          const current = Promise.withResolvers<ReportsPage>()
          state.getMyReports.mockReturnValueOnce(current.promise)

          changeSession(transition)
          await nextTick()

          expect(publishedState(wrapper)).toEqual({
            reports: [],
            total: null,
            error: null,
            cursor: null,
            hasMore: false,
            loading: true,
            loadingMore: false,
          })
          expect(wrapper.find('.report-card').exists()).toBe(false)
          expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
          expect(state.getMyReports).toHaveBeenLastCalledWith(
            { limit: 20, cursor: null },
            { signal: expect.any(AbortSignal), skipErrorToast: true }
          )

          current.resolve(reportPage('current'))
          await flushPromises()
          expect(publishedState(wrapper).reports).toEqual(['current'])
          expect(publishedState(wrapper).total).toBe(12)
          expect(state.getMyReports).toHaveBeenCalledTimes(2)
        })

        it.each([
          { stage: 'initial list', outcome: 'success' },
          { stage: 'initial list', outcome: 'failure' },
          { stage: 'pagination', outcome: 'success' },
          { stage: 'pagination', outcome: 'failure' },
          { stage: 'summary', outcome: 'count' },
          { stage: 'summary', outcome: 'missing count' },
          { stage: 'summary', outcome: 'failure' },
        ] as const)('ignores an old $stage returning $outcome', async ({ stage, outcome }) => {
          const oldList = Promise.withResolvers<ReportsPage>()
          const oldSummary = Promise.withResolvers<ReportsSummary>()
          if (stage === 'initial list') state.getMyReports.mockReturnValueOnce(oldList.promise)
          if (stage === 'summary') state.getSummary.mockReturnValueOnce(oldSummary.promise)
          const wrapper = mountReportsTab()
          await flushPromises()
          if (stage === 'pagination') {
            state.getMyReports.mockReturnValueOnce(oldList.promise)
            await wrapper.get('.load-more-section-stub').trigger('click')
          }
          const oldSignal =
            stage === 'summary'
              ? state.getSummary.mock.lastCall?.[0]?.signal
              : state.getMyReports.mock.lastCall?.[1]?.signal
          const current = Promise.withResolvers<ReportsPage>()
          state.getMyReports.mockReturnValueOnce(current.promise)

          changeSession(transition)
          await nextTick()
          const previous = publishedState(wrapper)
          if (outcome === 'failure') {
            if (stage === 'summary') oldSummary.reject(new Error('Old summary failed'))
            else oldList.reject(new Error('Old list failed'))
          } else if (stage === 'summary') {
            oldSummary.resolve(outcome === 'count' ? { reports: 99 } : {})
          } else oldList.resolve(reportPage('old'))
          await flushPromises()

          expect(publishedState(wrapper)).toEqual(previous)
          expect(previous.reports).toEqual([])
          expect(previous.loading).toBe(true)
          expect(oldSignal?.aborted).toBe(true)
          expect(state.getSummary).toHaveBeenCalledTimes(stage === 'initial list' ? 0 : 1)

          current.resolve(reportPage('current'))
          await flushPromises()
          expect(publishedState(wrapper).reports).toEqual(['current'])
          expect(wrapper.get('.load-more-section-stub').attributes('data-error')).toBeUndefined()
          expect(publishedState(wrapper).total).toBe(12)
          expect(publishedState(wrapper).loading).toBe(false)
        })
      }
    )

    it.each(['list', 'summary'] as const)(
      'clears private state on logout and ignores the pending %s',
      async (stage) => {
        const list = Promise.withResolvers<ReportsPage>()
        const summary = Promise.withResolvers<ReportsSummary>()
        if (stage === 'summary') state.getSummary.mockReturnValueOnce(summary.promise)
        const wrapper = mountReportsTab()
        await flushPromises()
        if (stage === 'list') {
          state.getMyReports.mockReturnValueOnce(list.promise)
          pageSize.value = 30
          await nextTick()
        }
        const signal =
          stage === 'list'
            ? state.getMyReports.mock.lastCall?.[1]?.signal
            : state.getSummary.mock.lastCall?.[0]?.signal
        const listCalls = state.getMyReports.mock.calls.length

        transitionAuthSessionScope(null)
        state.authStore.user = null
        await nextTick()
        if (stage === 'list') list.resolve(reportPage('old'))
        else summary.resolve({ reports: 99 })
        await flushPromises()
        pageSize.value = 40
        await flushPromises()

        expect(publishedState(wrapper)).toEqual({
          reports: [],
          total: null,
          error: null,
          cursor: null,
          hasMore: false,
          loading: false,
          loadingMore: false,
        })
        expect(signal?.aborted).toBe(true)
        expect(state.getMyReports).toHaveBeenCalledTimes(listCalls)
        expect(state.getSummary).toHaveBeenCalledTimes(1)
      }
    )

    it('does not read private reports without an account', async () => {
      state.authStore.user = null
      transitionAuthSessionScope(null)
      const wrapper = mountReportsTab()
      await flushPromises()

      expect(publishedState(wrapper).reports).toEqual([])
      expect(publishedState(wrapper).loading).toBe(false)
      expect(state.getMyReports).not.toHaveBeenCalled()
      expect(state.getSummary).not.toHaveBeenCalled()
    })

    it.each(['another account', 'same account session', 'account only'] as const)(
      'rejects old pagination, retry and summary entries before the %s watcher runs',
      async (transition) => {
        const wrapper = mountReportsTab()
        await flushPromises()
        const current = Promise.withResolvers<ReportsPage>()
        state.getMyReports.mockReturnValueOnce(current.promise)

        changeSession(transition)
        wrapper.get<HTMLButtonElement>('.load-more-section-stub').element.click()
        const retry: Promise<boolean> = Reflect.get(wrapper.vm, 'fetchReports')()
        const summary: Promise<void> = Reflect.get(wrapper.vm, 'refreshReportsSummary')()

        expect(state.getMyReports).toHaveBeenCalledTimes(1)
        expect(state.getSummary).toHaveBeenCalledTimes(1)
        expect(await retry).toBe(false)
        await summary
        await flushPromises()
        expect(publishedState(wrapper).reports).toEqual([])
        expect(publishedState(wrapper).loading).toBe(true)
        current.resolve(reportPage('current'))
        await flushPromises()
        expect(publishedState(wrapper).reports).toEqual(['current'])
      }
    )

    it.each(['success', 'failure'] as const)(
      'ignores an old list %s queued before an account-only change is observed',
      async (outcome) => {
        const pending = Promise.withResolvers<ReportsPage>()
        state.getMyReports.mockReturnValueOnce(pending.promise)
        const wrapper = mountReportsTab()
        const current = Promise.withResolvers<ReportsPage>()
        state.getMyReports.mockReturnValueOnce(current.promise)

        if (outcome === 'success') pending.resolve(reportPage('old'))
        else pending.reject(new Error('Old list failed'))
        state.authStore.user = { id: 'another-user' }
        await flushPromises()

        expect(publishedState(wrapper).reports).toEqual([])
        expect(publishedState(wrapper).error).toBeNull()
        expect(publishedState(wrapper).loading).toBe(true)
        expect(state.getSummary).not.toHaveBeenCalled()
        current.resolve(reportPage('current'))
        await flushPromises()
        expect(publishedState(wrapper).reports).toEqual(['current'])
      }
    )

    it.each(['success', 'failure'] as const)(
      'ignores a pending list %s and later session changes after unmount',
      async (outcome) => {
        const pending = Promise.withResolvers<ReportsPage>()
        state.getMyReports.mockReturnValueOnce(pending.promise)
        const wrapper = mountReportsTab()
        const signal = state.getMyReports.mock.lastCall?.[1]?.signal
        const previous = publishedState(wrapper)

        wrapper.unmount()
        changeSession('another account')
        if (outcome === 'success') pending.resolve(reportPage('old'))
        else pending.reject(new Error('Old list failed'))
        await flushPromises()

        expect(publishedState(wrapper)).toEqual(previous)
        expect(signal?.aborted).toBe(true)
        expect(state.getMyReports).toHaveBeenCalledTimes(1)
        expect(state.getSummary).not.toHaveBeenCalled()
      }
    )
  })

  describe('summary requests', () => {
    beforeEach(() => {
      state.getMyReports.mockResolvedValue(reportPage('initial'))
      state.getSummary.mockResolvedValue({ reports: 12 })
    })

    it('publishes the count using a silent request independent from the list', async () => {
      const wrapper = mountReportsTab()
      await flushPromises()

      expect(Reflect.get(wrapper.vm, 'total')).toBe(12)
      expect(state.getSummary).toHaveBeenCalledWith({
        signal: expect.any(AbortSignal),
        skipErrorToast: true,
      })
      expect(state.getSummary.mock.calls[0]?.[0]?.signal).not.toBe(
        state.getMyReports.mock.calls[0]?.[1]?.signal
      )
    })

    it.each([false, true])(
      'falls back to the loaded count on failure (empty: %s)',
      async (empty) => {
        if (empty) {
          state.getMyReports.mockResolvedValue({ items: [], has_more: false, next_cursor: null })
        }
        state.getSummary.mockRejectedValue(new Error('Summary unavailable'))
        const wrapper = mountReportsTab()
        await flushPromises()

        expect(
          wrapper
            .findAll('.load-more-section-stub')
            .map((button) => button.attributes('data-total'))
        ).toEqual(empty ? [] : ['1'])
        expect(Reflect.get(wrapper.vm, 'total')).toBeNull()
        expect(wrapper.find('[data-variant="error"]').exists()).toBe(false)
      }
    )

    describe('count sources across list resets', () => {
      const loadedRows = Array.from(
        { length: 4 },
        (_, index) => reportPage(`count-${index + 1}`).items
      ).flat()
      const refreshedPage: ReportsPage = {
        items: loadedRows,
        has_more: true,
        next_cursor: 'after-count-reset',
      }

      beforeEach(() => {
        state.getMyReports
          .mockResolvedValueOnce({
            items: loadedRows.slice(0, 2),
            has_more: true,
            next_cursor: 'before-count-reset',
          })
          .mockResolvedValue(refreshedPage)
      })

      describe.each([40, 0])('with a confirmed count of %s', (knownCount) => {
        it.each(['failure', 'missing count', 'exact count'] as const)(
          'preserves the confirmed count during reset and handles the next summary %s',
          async (outcome) => {
            const pendingList = Promise.withResolvers<ReportsPage>()
            const pendingSummary = Promise.withResolvers<ReportsSummary>()
            state.getSummary
              .mockResolvedValueOnce({ reports: knownCount })
              .mockReturnValueOnce(pendingSummary.promise)
            const wrapper = mountReportsTab()
            await wrapper.setProps({ showHeader: true })
            await flushPromises()
            expect(wrapper.findAll('.report-card')).toHaveLength(2)
            expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe(
              String(knownCount)
            )

            state.getMyReports.mockReturnValueOnce(pendingList.promise)
            pageSize.value = 30
            await nextTick()

            expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
            expect(wrapper.findAll('.profile-item-count').map((count) => count.text())).toEqual(
              knownCount === 0 ? [] : [String(knownCount)]
            )
            expect(Reflect.get(wrapper.vm, 'total')).toBe(knownCount)
            expect(state.getMyReports).toHaveBeenCalledTimes(2)
            expect(state.getMyReports).toHaveBeenLastCalledWith(
              { limit: 30, cursor: null },
              { signal: expect.any(AbortSignal), skipErrorToast: true }
            )
            expect(state.getSummary).toHaveBeenCalledTimes(1)
            pendingList.resolve(refreshedPage)
            await flushPromises()

            expect(wrapper.findAll('.report-card')).toHaveLength(4)
            expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe(
              String(knownCount)
            )
            expect(Reflect.get(wrapper.vm, 'total')).toBe(knownCount)
            expect(state.getSummary).toHaveBeenCalledTimes(2)
            expect(state.getSummary).toHaveBeenLastCalledWith({
              signal: expect.any(AbortSignal),
              skipErrorToast: true,
            })
            if (outcome === 'failure') pendingSummary.reject(new Error('Summary unavailable'))
            else pendingSummary.resolve(outcome === 'exact count' ? { reports: 24 } : {})
            await flushPromises()

            const expectedTotal = outcome === 'exact count' ? 24 : knownCount
            expect.soft(Reflect.get(wrapper.vm, 'total')).toBe(expectedTotal)
            expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe(
              String(expectedTotal)
            )
            expect(state.getSummary).toHaveBeenCalledTimes(2)
            expect(wrapper.find('[data-variant="error"]').exists()).toBe(false)
          }
        )
      })

      it.each(['failure', 'missing count'] as const)(
        'keeps an unknown count based on refreshed rows while pending and after summary %s',
        async (outcome) => {
          const pendingSummary = Promise.withResolvers<ReportsSummary>()
          state.getSummary
            .mockRejectedValueOnce(new Error('Initial summary unavailable'))
            .mockReturnValueOnce(pendingSummary.promise)
          const wrapper = mountReportsTab()
          await flushPromises()

          expect(wrapper.findAll('.report-card')).toHaveLength(2)
          expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('2')
          expect.soft(Reflect.get(wrapper.vm, 'total')).toBeNull()
          pageSize.value = 30
          await flushPromises()

          expect(wrapper.findAll('.report-meta').map((report) => report.text())).toEqual([
            'profile.reportIdLabel #count-1',
            'profile.reportIdLabel #count-2',
            'profile.reportIdLabel #count-3',
            'profile.reportIdLabel #count-4',
          ])
          expect(state.getMyReports).toHaveBeenCalledTimes(2)
          expect(state.getMyReports).toHaveBeenLastCalledWith(
            { limit: 30, cursor: null },
            { signal: expect.any(AbortSignal), skipErrorToast: true }
          )
          expect(state.getSummary).toHaveBeenCalledTimes(2)
          expect.soft(Reflect.get(wrapper.vm, 'total')).toBeNull()
          expect.soft(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('4')
          if (outcome === 'failure')
            pendingSummary.reject(new Error('Refreshed summary unavailable'))
          else pendingSummary.resolve({})
          await flushPromises()

          expect.soft(Reflect.get(wrapper.vm, 'total')).toBeNull()
          expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('4')
          expect(wrapper.findAll('.report-card')).toHaveLength(4)
          expect(state.getSummary).toHaveBeenCalledTimes(2)
          expect(wrapper.find('[data-variant="error"]').exists()).toBe(false)
        }
      )
    })

    describe.each(['page size reset', 'unmount'] as const)('after %s', (transition) => {
      it.each(['count', 'missing count', 'failure'] as const)(
        'ignores the old summary with %s',
        async (outcome) => {
          const pending = Promise.withResolvers<ReportsSummary>()
          state.getSummary.mockReturnValueOnce(pending.promise)
          const wrapper = mountReportsTab()
          await flushPromises()
          const config = state.getSummary.mock.calls[0]?.[0]
          const nextList = Promise.withResolvers<ReturnType<typeof reportPage>>()

          if (transition === 'page size reset') {
            state.getMyReports.mockReturnValueOnce(nextList.promise)
            pageSize.value = 30
            await nextTick()
          } else {
            wrapper.unmount()
          }
          expect.soft(config?.signal?.aborted).toBe(true)
          expect(state.getSummary).toHaveBeenCalledTimes(1)
          if (transition === 'page size reset') {
            nextList.resolve(reportPage('reset'))
            await flushPromises()
          }
          const publishedTotal: unknown = Reflect.get(wrapper.vm, 'total')
          expect(publishedTotal).toBe(transition === 'page size reset' ? 12 : null)

          if (outcome === 'failure') {
            pending.reject(new Error('Old summary failed'))
          } else {
            pending.resolve(outcome === 'count' ? { reports: 99 } : {})
          }
          await flushPromises()

          expect(Reflect.get(wrapper.vm, 'total')).toBe(publishedTotal)
          expect(state.getSummary).toHaveBeenCalledTimes(transition === 'page size reset' ? 2 : 1)
        }
      )
    })

    it('still cancels a newer summary after the old request settles', async () => {
      const oldSummary = Promise.withResolvers<ReportsSummary>()
      const newSummary = Promise.withResolvers<ReportsSummary>()
      state.getSummary
        .mockReturnValueOnce(oldSummary.promise)
        .mockReturnValueOnce(newSummary.promise)
      const wrapper = mountReportsTab()
      await flushPromises()

      pageSize.value = 30
      await flushPromises()
      const config = state.getSummary.mock.calls[1]?.[0]

      oldSummary.resolve({ reports: 99 })
      await flushPromises()
      wrapper.unmount()
      expect(config?.signal?.aborted).toBe(true)

      newSummary.resolve({ reports: 12 })
      await flushPromises()
      expect(Reflect.get(wrapper.vm, 'total')).toBe(null)
    })
  })
})
