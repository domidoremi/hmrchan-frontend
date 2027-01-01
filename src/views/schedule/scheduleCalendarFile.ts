import type { ScheduleResponse } from '@/api/scheduleService'
import { publicIdKey } from '@/types/publicId'
import { parseScheduleInstant, resolveScheduleSourceDays } from '@/utils/scheduleSourceTime'
import { formatCalendarDateKey, resolveScheduleDetailLead } from './schedulePageModel'

function calendarText(value: string) {
  return value
    .trim()
    .replace(/[\\,;]/g, '\\$&')
    .replace(/\r\n?|\n/g, '\\n')
    .replace(/\p{Cc}/gu, '')
}

// RFC 5545 counts UTF-8 octets, including the space introducing a continuation.
function foldLine(line: string) {
  const encoder = new TextEncoder()
  let width = 0
  let output = ''
  for (const character of line) {
    const bytes = encoder.encode(character).length
    if (width + bytes > 75) {
      output += '\r\n '
      width = 1
    }
    width += bytes
    output += character
  }
  return output
}

function utcTime(date: Date | undefined) {
  if (!date || date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) return null
  return date.toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z'
}

function eventDates(event: ScheduleResponse) {
  if (event.is_all_day === true) {
    const days = resolveScheduleSourceDays(event)
    if (!days) return null
    // Display dates include the last civil day. Calendars use an exclusive end.
    const after = new Date(days.end ?? days.start)
    after.setUTCDate(after.getUTCDate() + 1)
    if (after.getUTCFullYear() > 9999) return null
    return {
      fileDay: days.start,
      suffix: ';VALUE=DATE',
      start: days.start.replaceAll('-', ''),
      end: after.toISOString().slice(0, 10).replaceAll('-', ''),
    }
  }
  if (event.is_all_day !== false) return null
  const instant = parseScheduleInstant(event.start_date)
  if (!instant) return null
  const start = utcTime(instant.date)
  const end = utcTime(parseScheduleInstant(event.end_date)?.date)
  if (!start || (event.end_date != null && (!end || end <= start))) return null
  return { fileDay: formatCalendarDateKey(instant.date), suffix: '', start, end }
}

export function scheduleCalendarFile(event: ScheduleResponse, permalink: string) {
  if (event.is_published !== true) return null
  const dates = eventDates(event)
  const title = calendarText(event.title)
  if (!dates || !title) return null

  const stamp =
    utcTime(parseScheduleInstant(event.updated_at ?? event.created_at)?.date) ?? utcTime(new Date())
  const location = [event.venue, event.venue_address]
    .filter((value): value is string => typeof value === 'string' && Boolean(value.trim()))
    .map(calendarText)
    .join(' ')
  const lead = calendarText(resolveScheduleDetailLead(event))
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MomiChan//Schedule//EN',
    'BEGIN:VEVENT',
    'UID:momichan-schedule-' + encodeURIComponent(publicIdKey(event.id)),
    'DTSTAMP:' + stamp,
    'DTSTART' + dates.suffix + ':' + dates.start,
    ...(dates.end ? ['DTEND' + dates.suffix + ':' + dates.end] : []),
    'SUMMARY:' + title,
    ...(location ? ['LOCATION:' + location] : []),
    ...(lead ? ['DESCRIPTION:' + lead] : []),
    'URL:' + permalink,
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return {
    filename: 'momichan-' + dates.fileDay.replaceAll('-', '') + '.ics',
    contents: lines.map(foldLine).join('\r\n') + '\r\n',
  }
}
