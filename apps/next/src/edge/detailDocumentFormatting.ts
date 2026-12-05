export function normalizeText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

export function formatPlatform(platform: string): string {
  const value = normalizeText(platform)
  if (!value) return 'Public post'

  const map: Record<string, string> = {
    youtube: 'YouTube',
    twitter: 'X',
    x: 'X',
    instagram: 'Instagram',
    tiktok: 'TikTok',
    bilibili: 'Bilibili',
    text: 'Text',
    story: 'Story',
  }

  const key = value.toLowerCase()
  return (Object.hasOwn(map, key) ? map[key] : undefined) ?? value
}

export function formatDiscussionCategory(category: string): string {
  const value = normalizeText(category).toLowerCase()
  const map: Record<string, string> = {
    general: 'General',
    question: 'Question',
    sharing: 'Sharing',
    feedback: 'Feedback',
  }

  return (
    (Object.hasOwn(map, value) ? map[value] : undefined) ??
    (value ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : 'Discussion')
  )
}

export function formatScheduleCategory(category: string): string {
  const value = normalizeText(category).toLowerCase()
  const map: Record<string, string> = {
    live: 'Live',
    media: 'Media',
    birth: 'Birthday',
    other: 'Other',
  }

  return (
    (Object.hasOwn(map, value) ? map[value] : undefined) ??
    (value ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : 'Event')
  )
}

export function formatMetric(value: number | null): string | null {
  if (value === null || value < 0) return null
  if (value >= 1000000) return `${(value / 1000000).toFixed(1).replace(/\.0$/, '')}M`
  if (value >= 1000) return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}K`
  return String(value)
}

export function formatIsoDate(value: string | null | undefined): string | null {
  const normalized = normalizeText(value)
  if (!normalized) return null
  const parsed = new Date(normalized)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed.toISOString().slice(0, 10)
}

export function formatIsoDateTime(value: string | null | undefined): string | null {
  const normalized = normalizeText(value)
  if (!normalized) return null
  const parsed = new Date(normalized)
  if (Number.isNaN(parsed.getTime())) return null
  const iso = parsed.toISOString()
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`
}

export function formatDuration(value: number | null): string | null {
  if (value === null || value <= 0) return null
  const hours = Math.floor(value / 3600)
  const minutes = Math.floor((value % 3600) / 60)
  const seconds = Math.floor(value % 60)
  const parts = [
    hours > 0 ? `${hours}h` : '',
    minutes > 0 ? `${minutes}m` : '',
    hours === 0 && seconds > 0 ? `${seconds}s` : '',
  ].filter(Boolean)
  return parts.join(' ') || `${Math.round(value)}s`
}
