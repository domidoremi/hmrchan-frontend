import { describe, expect, it } from 'vitest'

import type { ScheduleResponse } from '@/api/scheduleService'
import { resolveScheduleDetailDates, scheduleReturnQuery } from '../scheduleDetailDates'

const tokyoMarker = {
  version: 1,
  zone: 'Asia/Tokyo',
  start: '2026-06-30T15:00:00+00:00',
  end: '2026-07-01T15:00:00+00:00',
  all_day: true,
  start_day: '2026-07-01',
  end_day: '2026-07-02',
}

const tokyoEvent = {
  id: 'tokyo-all-day',
  title: 'Tokyo all-day event',
  category: 'live',
  start_date: '2026-06-30T15:00:00Z',
  end_date: '2026-07-01T15:00:00Z',
  is_all_day: true,
  is_published: true,
  created_at: '2026-06-01T00:00:00Z',
  metadata: { schedule_time: tokyoMarker },
} satisfies ScheduleResponse

describe('resolveScheduleDetailDates', () => {
  it('returns no dates while the detail record is absent or has no start', () => {
    expect(resolveScheduleDetailDates(null)).toBeNull()
    expect(resolveScheduleDetailDates({ ...tokyoEvent, start_date: '' })).toBeNull()
  })

  it('shows a trusted one-day event once even when its stored start is the previous day', () => {
    expect(resolveScheduleDetailDates(tokyoEvent)).toEqual({
      start: '2026-07-01',
      end: null,
      civil: true,
    })
  })

  it('preserves the source date for a trusted event without an end', () => {
    const event = {
      ...tokyoEvent,
      end_date: null,
      metadata: { schedule_time: { ...tokyoMarker, end: null, end_day: null } },
    }
    expect(resolveScheduleDetailDates(event)).toEqual({
      start: '2026-07-01',
      end: null,
      civil: true,
    })
  })

  it('shows the last included day of a multi-day event with a fixed source offset', () => {
    const event = {
      ...tokyoEvent,
      start_date: '2026-06-30T18:30:00Z',
      end_date: '2026-07-03T18:30:00Z',
      metadata: {
        schedule_time: {
          ...tokyoMarker,
          zone: 'UTC+05:30',
          start: '2026-06-30T18:30:00+00:00',
          end: '2026-07-03T18:30:00+00:00',
          end_day: '2026-07-04',
        },
      },
    }
    expect(resolveScheduleDetailDates(event)).toEqual({
      start: '2026-07-01',
      end: '2026-07-03',
      civil: true,
    })
  })

  it.each([
    ['an unknown time zone', { zone: 'Asia/Unknown' }],
    ['a valid zone whose local day differs', { zone: 'UTC' }],
    ['a different start day', { start_day: '2026-07-02' }],
    ['a stale end instant', { end: '2026-07-02T15:00:00+00:00' }],
    ['a missing end day', { end_day: null }],
    [
      'a sub-millisecond difference in the start instant',
      { start: '2026-06-30T15:00:00.000001+00:00' },
    ],
    ['a timed marker', { all_day: false }],
  ] as const)('keeps the stored instants when the all-day marker has %s', (_, change) => {
    const event = { ...tokyoEvent, metadata: { schedule_time: { ...tokyoMarker, ...change } } }
    expect(resolveScheduleDetailDates(event)).toEqual({
      start: tokyoEvent.start_date,
      end: tokyoEvent.end_date,
      civil: false,
    })
  })

  it('keeps the original instants when the detail record is timed', () => {
    expect(resolveScheduleDetailDates({ ...tokyoEvent, is_all_day: false })).toEqual({
      start: tokyoEvent.start_date,
      end: tokyoEvent.end_date,
      civil: false,
    })
  })

  it('omits an identical end on a legacy all-day event', () => {
    expect(
      resolveScheduleDetailDates({
        ...tokyoEvent,
        end_date: tokyoEvent.start_date,
        metadata: null,
      })
    ).toEqual({ start: tokyoEvent.start_date, end: null, civil: false })
  })
})

describe('scheduleReturnQuery', () => {
  const current = { month: '2026-07', date: '2026-07-02', view: 'month', category: 'live' }

  it.each([
    { start: '1969-12-31', end: null, civil: true },
    { start: '2101-01-01', end: null, civil: true },
    { start: '2100-12-31T16:00:00Z', end: null, civil: false },
  ])('keeps the browsed month when the return day is out of range: $start', (dates) => {
    expect(scheduleReturnQuery(current, dates)).toEqual({
      month: '2026-07',
      calendar: 'month',
      category: 'live',
    })
    expect(current).toEqual({
      month: '2026-07',
      date: '2026-07-02',
      view: 'month',
      category: 'live',
    })
  })

  it.each([
    [{ start: '1970-01-01', end: null, civil: true }, '1970-01', '1'],
    [{ start: '2100-12-31', end: null, civil: true }, '2100-12', '31'],
    [{ start: '1969-12-31T16:00:00Z', end: null, civil: false }, '1970-01', '1'],
  ] as const)('accepts supported source and Taipei dates: %o', (dates, month, day) => {
    expect(scheduleReturnQuery(current, dates)).toEqual({
      month,
      day,
      calendar: 'month',
      category: 'live',
    })
  })
})
