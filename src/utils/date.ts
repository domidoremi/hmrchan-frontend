type TranslateFunction = (key: string, params?: Record<string, unknown>) => string

const localeBcp47Map: Record<string, string> = {
  'zh-CN': 'zh-CN',
  'zh-TW': 'zh-TW',
  en: 'en-US',
  ja: 'ja-JP',
}

function currentBcp47(lang = document.documentElement.lang || 'en'): string {
  return localeBcp47Map[lang] ?? lang
}

function parseServerDate(dateStr: string): Date {
  if (!dateStr) return new Date(NaN)
  const normalized = dateStr.trim().replace(/([+-]\d{2})(\d{2})$/, '$1:$2')

  if (/[Zz]$/.test(normalized) || /[+-]\d{2}:\d{2}$/.test(normalized)) {
    return new Date(normalized)
  }

  return new Date(normalized + 'Z')
}

export function formatRelativeTime(dateStr: string, t: TranslateFunction, locale?: string): string {
  const date = parseServerDate(dateStr)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMs / 3600000)
  const diffDays = Math.floor(diffMs / 86400000)

  if (diffMins < 1) return t('common.justNow')
  if (diffMins < 60) return t('common.minutesAgo', { n: diffMins })
  if (diffHours < 24) return t('common.hoursAgo', { n: diffHours })
  if (diffDays < 7) return t('common.daysAgo', { n: diffDays })

  return date.toLocaleDateString(currentBcp47(locale))
}

export function formatDate(dateStr: string): string {
  return parseServerDate(dateStr).toLocaleDateString(currentBcp47())
}

export function formatDateTime(dateStr: string): string {
  return parseServerDate(dateStr).toLocaleString(currentBcp47())
}
