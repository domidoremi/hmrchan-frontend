import { describe, expect, it } from 'vitest'
import type { ScheduleResponse } from '@/api/scheduleService'
import { savedScheduleCalendarFile, scheduleCalendarFile } from '../scheduleCalendarFile'

const live = {
  id: '01956C36-70A0-79AD-BEE5-E9E279AE61FC',
  title: 'Autumn live',
  category: 'live',
  is_published: true,
  is_all_day: false,
  start_date: '2026-11-01T01:30:00-04:00',
  end_date: '2026-11-01T01:30:00-05:00',
  created_at: '2026-07-14T00:00:00Z',
  updated_at: '2026-09-02T18:00:01.123456+09:00',
} satisfies ScheduleResponse
const link = 'https://example.test/schedule/' + live.id

function exportEvent(fields: Partial<ScheduleResponse> = {}) {
  return scheduleCalendarFile({ ...live, ...fields }, link)
}

function unfold(contents: string) {
  return contents.replaceAll('\r\n ', '')
}

describe('schedule calendar file', () => {
  it('exports a single timed event across the repeated daylight-saving hour', () => {
    const file = exportEvent()!
    expect(unfold(file.contents).split('\r\n')).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//MomiChan//Schedule//EN',
      'BEGIN:VEVENT',
      'UID:momichan-schedule-' + live.id.toLowerCase(),
      'DTSTAMP:20260902T090001Z',
      'DTSTART:20261101T053000Z',
      'DTEND:20261101T063000Z',
      'SUMMARY:Autumn live',
      'URL:' + link,
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ])
  })

  it('names a timed event after the local date shown in the detail, including at New Year', () => {
    const midnight = new Date(2027, 0, 1, 0, 30)
    const file = exportEvent({ start_date: midnight.toISOString(), end_date: null })!
    expect(file.filename).toBe('momichan-20270101.ics')
    const utc = midnight.toISOString().replace(/[-:]/g, '').replace('.000', '')
    expect(file.contents).toContain('DTSTART:' + utc + '\r\n')
  })

  it('does not invent an end time and keeps the same UID when the route casing changes', () => {
    const file = exportEvent({ id: live.id.toLowerCase(), end_date: null, updated_at: null })!
    expect(file.contents).toContain('UID:momichan-schedule-' + live.id.toLowerCase())
    expect(file.contents).toContain('DTSTAMP:20260714T000000Z')
    expect(file.contents).not.toContain('DTEND')
    expect(file.contents).not.toContain('DURATION')
  })

  it('uses the full 75 octets and never splits a code point at a continuation', () => {
    const first = 'a'.repeat(67)
    const next = '花'.repeat(23) + '🌸'
    expect(exportEvent({ title: first })!.contents).toContain('SUMMARY:' + first + '\r\nURL:')
    expect(exportEvent({ title: first + 'b' })!.contents).toContain(
      'SUMMARY:' + first + '\r\n b\r\nURL:'
    )
    expect(exportEvent({ title: first + next + '🌸' })!.contents).toContain(
      'SUMMARY:' + first + '\r\n ' + next + '\r\n 🌸\r\nURL:'
    )
  })

  it('escapes plain text, uses the lead and wraps multibyte characters without splitting them', () => {
    const title = '花🌸'.repeat(35) + ', A; B\\C\r\nEncore'
    const { contents } = exportEvent({
      title,
      venue: 'Hall A, B',
      venue_address: '東京都; 南口',
      description: 'Opening; doors<br>Other notes',
    })!
    expect(contents).toContain('\r\n ')
    for (const line of contents.split('\r\n')) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    }
    const text = unfold(contents)
    expect(text).toContain('SUMMARY:' + '花🌸'.repeat(35) + '\\, A\\; B\\\\C\\nEncore\r\n')
    expect(text).toContain('LOCATION:Hall A\\, B 東京都\\; 南口\r\n')
    expect(text).toContain('DESCRIPTION:Opening\\; doors\r\n')
    expect(text).not.toContain('Other notes')
  })

  it.each([
    ['draft', { is_published: false }],
    ['missing source day', { is_all_day: true }],
    ['impossible date', { start_date: '2026-02-30T00:00:00Z' }],
    ['missing offset', { start_date: '2026-07-01T19:00:00' }],
    ['malformed end', { end_date: '' }],
    ['end before start', { end_date: '2026-11-01T05:29:59Z' }],
    ['same second', { end_date: '2026-11-01T05:30:00.123Z' }],
  ] as const)('does not offer an ambiguous or invalid file: %s', (_, fields) => {
    expect(exportEvent(fields)).toBeNull()
  })

  it.each([
    ['Asia/Tokyo', '2026-06-30T15:00:00Z', null, '2026-07-01', null, '20260702'],
    [
      'UTC+05:30',
      '2026-06-30T18:30:00Z',
      '2026-07-03T18:30:00Z',
      '2026-07-01',
      '2026-07-04',
      '20260704',
    ],
    [
      'America/New_York',
      '2026-03-08T05:00:00Z',
      '2026-03-09T04:00:00Z',
      '2026-03-08',
      '2026-03-09',
      '20260309',
    ],
    [
      'America/New_York',
      '2026-11-01T04:00:00Z',
      '2026-11-02T05:00:00Z',
      '2026-11-01',
      '2026-11-02',
      '20261102',
    ],
  ] as const)(
    'exports source civil dates with an exclusive end: %s %s',
    (zone, start, end, start_day, end_day, exclusive) => {
      const event = {
        is_all_day: true,
        start_date: start,
        end_date: end,
        metadata: {
          schedule_time: { version: 1, all_day: true, zone, start, end, start_day, end_day },
        },
      }
      const file = exportEvent(event)!
      const day = start_day.replaceAll('-', '')
      expect(file.filename).toBe('momichan-' + day + '.ics')
      expect(file.contents).toContain('DTSTART;VALUE=DATE:' + day + '\r\n')
      expect(file.contents).toContain('DTEND;VALUE=DATE:' + exclusive + '\r\n')
      expect(exportEvent({ ...event, start_date: '2026-01-01T00:00:00Z' })).toBeNull()
    }
  )
})

describe('saved schedule calendar', () => {
  const permalink = (id: string) => 'https://example.test/site/schedule/' + id
  const start = '2026-12-31T16:00:00Z'
  const holiday: ScheduleResponse = {
    ...live,
    id: 'new-year',
    title: '新年🌸'.repeat(12),
    is_all_day: true,
    start_date: start,
    end_date: null,
    metadata: {
      schedule_time: {
        version: 1,
        all_day: true,
        zone: 'Asia/Taipei',
        start,
        end: null,
        start_day: '2027-01-01',
        end_day: null,
      },
    },
  }

  it('keeps saved order and the original URL but writes just one VEVENT per UID', () => {
    const file = savedScheduleCalendarFile(
      [holiday, live, { ...live, id: live.id.toLowerCase(), title: 'Duplicate' }],
      permalink
    )!
    expect(file.filename).toBe('momichan-saved.ics')
    expect(file.count).toBe(2)
    const text = unfold(file.contents)
    expect(text.match(/^BEGIN:VCALENDAR/gm)).toHaveLength(1)
    expect(text.match(/^END:VCALENDAR/gm)).toHaveLength(1)
    expect(text.match(/^BEGIN:VEVENT/gm)).toHaveLength(2)
    expect(text.match(/^END:VEVENT/gm)).toHaveLength(2)
    expect(text).toContain('DTSTART;VALUE=DATE:20270101\r\nDTEND;VALUE=DATE:20270102')
    expect(text).toContain('DTSTART:20261101T053000Z\r\nDTEND:20261101T063000Z')
    expect(text).toContain('SUMMARY:' + holiday.title)
    expect(text).toContain('URL:' + permalink(holiday.id) + '\r\nEND:VEVENT\r\nBEGIN:VEVENT')
    expect(text).toContain('URL:' + permalink(live.id) + '\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n')
    expect(text).not.toContain('Duplicate')
    for (const line of file.contents.split('\r\n')) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    }
  })

  it('reports only exportable events without inventing dates for incomplete records', () => {
    const invalid = [
      { ...holiday, metadata: null },
      { ...live, id: 'draft', is_published: false },
      { ...live, id: 'bad-end', end_date: live.start_date },
    ]
    const file = savedScheduleCalendarFile([...invalid, live], permalink)!
    expect(file.count).toBe(1)
    expect(file.contents).toBe(scheduleCalendarFile(live, permalink(live.id))!.contents)
    expect(savedScheduleCalendarFile(invalid, permalink)).toBeNull()
    expect(savedScheduleCalendarFile([], permalink)).toBeNull()
  })
})
