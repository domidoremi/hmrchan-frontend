// An unreadable list must not be treated as empty when updating saved reminders.
export function readJournalReminders(key: string): Set<string> | null {
  try {
    const stored = localStorage.getItem(key)
    if (stored === null) return new Set()
    const ids: unknown = JSON.parse(stored)
    if (!Array.isArray(ids)) return null
    return new Set(ids.filter((id): id is string => typeof id === 'string' && !!id.trim()))
  } catch {
    return null
  }
}
