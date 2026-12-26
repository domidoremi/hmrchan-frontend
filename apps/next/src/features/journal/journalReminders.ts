import { publicIdKey } from '@/types/publicId'

// An unreadable list must not be treated as empty when updating saved reminders.
export function readJournalReminders(key: string): Map<string, string> | null {
  try {
    const stored = localStorage.getItem(key)
    const reminders = new Map<string, string>()
    if (stored === null) return reminders
    const ids: unknown = JSON.parse(stored)
    if (!Array.isArray(ids)) return null
    // Keep the first spelling and position for detail requests and subsequent writes.
    for (const id of ids) {
      if (typeof id !== 'string' || !id.trim()) continue
      const eventKey = publicIdKey(id)
      if (!reminders.has(eventKey)) reminders.set(eventKey, id)
    }
    return reminders
  } catch {
    return null
  }
}
