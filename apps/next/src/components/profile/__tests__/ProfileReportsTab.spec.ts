import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestConfig } from '@/api/client'

enableAutoUnmount(afterEach)

type ReportsSummary = { reports?: number | null }

const pageSize = ref(20)

const state = vi.hoisted(() => ({
  getMyReports: vi.fn(),
  getSummary: vi.fn<(config?: RequestConfig) => Promise<ReportsSummary>>(),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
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
    template: '<div class="load-more-section-stub" />',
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

describe('ProfileReportsTab', () => {
  beforeEach(() => {
    pageSize.value = 20
    state.getMyReports.mockReset()
    state.getSummary.mockReset()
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

  describe('summary requests', () => {
    function reportPage(id: string) {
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

        expect(Reflect.get(wrapper.vm, 'total')).toBe(empty ? null : 1)
        expect(wrapper.find('[data-variant="error"]').exists()).toBe(false)
      }
    )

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
