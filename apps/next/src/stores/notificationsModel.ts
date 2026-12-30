import type { InboxPreference, InboxSummary } from '@/api/inboxService'

function createSummaryCounter(count = 0, isCapped = false) {
  return { count, is_capped: isCapped }
}

export function createEmptySummary(): InboxSummary {
  return {
    total: createSummaryCounter(),
    categories: {
      interaction: createSummaryCounter(),
      security: createSummaryCounter(),
      system: createSummaryCounter(),
    },
  }
}

export function createDefaultPreferences(): InboxPreference[] {
  return [
    { category: 'interaction', inbox_enabled: true, email_enabled: false },
    { category: 'security', inbox_enabled: true, email_enabled: true },
    { category: 'system', inbox_enabled: true, email_enabled: true },
  ]
}

export function normalizeSummary(summary: InboxSummary | null | undefined): InboxSummary {
  const safe = summary ?? createEmptySummary()
  return {
    total: {
      count: safe.total?.count ?? 0,
      is_capped: safe.total?.is_capped ?? false,
    },
    categories: {
      interaction: {
        count: safe.categories?.interaction?.count ?? 0,
        is_capped: safe.categories?.interaction?.is_capped ?? false,
      },
      security: {
        count: safe.categories?.security?.count ?? 0,
        is_capped: safe.categories?.security?.is_capped ?? false,
      },
      system: {
        count: safe.categories?.system?.count ?? 0,
        is_capped: safe.categories?.system?.is_capped ?? false,
      },
    },
  }
}

export function formatCappedCount(count: number, isCapped: boolean): string | undefined {
  if (count <= 0) return undefined
  return isCapped ? `${count}+` : `${count}`
}
