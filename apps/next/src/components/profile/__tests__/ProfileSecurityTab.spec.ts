import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuditActivityResponse } from '@/api/auditService'

const securityMocks = vi.hoisted(() => ({
  getMySecuritySummary: vi.fn(),
  getMyActivity: vi.fn(),
  formatRelativeTime: vi.fn((value: string | null | undefined) => `relative:${value ?? 'none'}`),
  formatDateTime: vi.fn((value: string | null | undefined) => {
    if (!value) return ''
    const date = new Date(value)
    return Number.isFinite(date.getTime()) ? date.toLocaleString() : ''
  }),
}))

const locale = ref('en')

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale,
  }),
}))

vi.mock('@/api', () => {
  class MockApiError extends Error {}
  return {
    ApiError: MockApiError,
    auditService: {
      getMySecuritySummary: securityMocks.getMySecuritySummary,
      getMyActivity: securityMocks.getMyActivity,
    },
  }
})

vi.mock('@/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/date')>()),
  formatDateTime: securityMocks.formatDateTime,
  formatRelativeTime: securityMocks.formatRelativeTime,
}))

vi.mock('@/components/ui/Skeleton.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({ name: 'MockSkeleton', template: '<div data-testid="skeleton" />' }),
  }
})

vi.mock('@/components/ui/StateIndicator.vue', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      name: 'MockStateIndicator',
      props: ['variant', 'description'],
      emits: ['action'],
      template:
        '<div data-testid="state-indicator" :data-variant="variant" :data-description="description" @click="$emit(\'action\')" />',
    }),
  }
})

import ProfileSecurityTab from '../ProfileSecurityTab.vue'

describe('ProfileSecurityTab', () => {
  beforeEach(() => {
    locale.value = 'en'
    securityMocks.getMySecuritySummary.mockReset()
    securityMocks.getMyActivity.mockReset()
    securityMocks.formatRelativeTime.mockClear()

    securityMocks.getMySecuritySummary.mockResolvedValue({
      total_logins: 20,
      failed_logins: 2,
      password_changes: 1,
      new_devices: 3,
      security_events: 8,
      last_login: '2026-04-10T00:00:00.000Z',
      last_password_change: '2026-04-09T00:00:00.000Z',
    })
    securityMocks.getMyActivity.mockResolvedValue({
      items: [
        {
          id: 1,
          severity: 'info',
          success: true,
          event_type: 'login',
          event_description: 'Successful login',
          created_at: '2026-04-10T00:00:00.000Z',
          request_path: '/login',
          ip_address: '127.0.0.1',
          device_type: 'desktop',
        },
      ],
    } satisfies AuditActivityResponse)
  })

  it('loads and renders security summary and activity feed', async () => {
    const wrapper = mount(ProfileSecurityTab, {
      global: {
        mocks: {
          $t: (key: string) => key,
        },
      },
    })
    await flushPromises()

    expect(securityMocks.getMySecuritySummary).toHaveBeenCalledWith(
      30,
      expect.objectContaining({ signal: expect.any(AbortSignal), skipErrorToast: true })
    )
    expect(securityMocks.getMyActivity).toHaveBeenCalledWith(
      { days: 30, limit: 10 },
      expect.objectContaining({ signal: expect.any(AbortSignal), skipErrorToast: true })
    )
    expect(wrapper.text()).toContain('8')
    expect(wrapper.text()).toContain('20')
    expect(wrapper.text()).toContain('Successful login')
    expect(wrapper.text()).toContain('relative:2026-04-10T00:00:00.000Z')
    expect(wrapper.text()).toContain('/login')
    expect(wrapper.text()).toContain('127.0.0.1')
  })

  it('shows error state and retries on action', async () => {
    securityMocks.getMySecuritySummary.mockRejectedValueOnce(new Error('boom'))
    securityMocks.getMyActivity.mockRejectedValueOnce(new Error('boom'))

    const wrapper = mount(ProfileSecurityTab, {
      global: {
        mocks: {
          $t: (key: string) => key,
        },
      },
    })
    await flushPromises()

    const indicator = wrapper.get('[data-testid="state-indicator"]')
    expect(indicator.attributes('data-variant')).toBe('error')
    expect(indicator.attributes('data-description')).toBe('common.error')

    await indicator.trigger('click')
    await flushPromises()

    expect(securityMocks.getMySecuritySummary).toHaveBeenCalledTimes(2)
    expect(securityMocks.getMyActivity).toHaveBeenCalledTimes(2)
  })

  it('uses the missing-value label for invalid security summary dates', async () => {
    securityMocks.getMySecuritySummary.mockResolvedValueOnce({
      total_logins: 0,
      failed_logins: 0,
      password_changes: 0,
      new_devices: 0,
      security_events: 0,
      last_login: 'not-a-date',
      last_password_change: 'not-a-date',
    })
    const wrapper = mount(ProfileSecurityTab, {
      global: { mocks: { $t: (key: string) => key } },
    })
    await flushPromises()

    expect(wrapper.findAll('.meta-value').map((item) => item.text())).toEqual(['—', '—'])
    expect(wrapper.text()).not.toContain('Invalid Date')
  })

  it('reformats loaded security timestamps when the application locale changes', async () => {
    const wrapper = mount(ProfileSecurityTab, {
      global: { mocks: { $t: (key: string) => key } },
    })
    await flushPromises()

    const dates = ['2026-04-10T00:00:00.000Z', '2026-04-09T00:00:00.000Z']
    for (const language of ['en', 'zh-CN', 'zh-TW', 'ja', 'en']) {
      locale.value = language
      await flushPromises()

      expect(wrapper.findAll('.summary-meta .meta-value').map((node) => node.text())).toEqual(
        dates.map((value) => new Date(value).toLocaleString(language))
      )
    }
    expect(securityMocks.getMySecuritySummary).toHaveBeenCalledTimes(1)
    expect(securityMocks.getMyActivity).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('aborts in-flight requests when unmounted and ignores late responses', async () => {
    const summary = Promise.withResolvers<{
      total_logins: number
      failed_logins: number
      password_changes: number
      new_devices: number
      security_events: number
    }>()
    const activity = Promise.withResolvers<AuditActivityResponse>()
    securityMocks.getMySecuritySummary.mockReturnValueOnce(summary.promise)
    securityMocks.getMyActivity.mockReturnValueOnce(activity.promise)

    const wrapper = mount(ProfileSecurityTab, {
      global: { mocks: { $t: (key: string) => key } },
    })
    await flushPromises()

    const summarySignal = securityMocks.getMySecuritySummary.mock.calls[0]?.[1]?.signal
    const activitySignal = securityMocks.getMyActivity.mock.calls[0]?.[1]?.signal
    wrapper.unmount()
    expect(summarySignal?.aborted).toBe(true)
    expect(activitySignal?.aborted).toBe(true)

    summary.resolve({
      total_logins: 99,
      failed_logins: 0,
      password_changes: 0,
      new_devices: 0,
      security_events: 99,
    })
    activity.resolve({ items: [] })
    await flushPromises()
  })

  it('does not let a stale response from a previous retry overwrite current state', async () => {
    const staleSummary = Promise.withResolvers<{
      total_logins: number
      failed_logins: number
      password_changes: number
      new_devices: number
      security_events: number
    }>()
    securityMocks.getMySecuritySummary.mockReturnValueOnce(staleSummary.promise)
    securityMocks.getMyActivity.mockRejectedValueOnce(new Error('first attempt failed'))

    const wrapper = mount(ProfileSecurityTab, {
      global: { mocks: { $t: (key: string) => key } },
    })
    await flushPromises()

    securityMocks.getMySecuritySummary.mockResolvedValueOnce({
      total_logins: 7,
      failed_logins: 1,
      password_changes: 2,
      new_devices: 3,
      security_events: 4,
    })
    securityMocks.getMyActivity.mockResolvedValueOnce({ items: [] })
    await wrapper.get('[data-testid="state-indicator"]').trigger('click')
    await flushPromises()

    staleSummary.reject(new Error('late stale failure'))
    await flushPromises()

    expect(wrapper.text()).toContain('7')
    expect(wrapper.find('[data-testid="state-indicator"]').attributes('data-description')).not.toBe(
      'common.error'
    )
    wrapper.unmount()
  })
})
