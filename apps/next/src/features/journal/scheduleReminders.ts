import { publicIdKey } from '@/types/publicId'

export function readScheduleReminders(key: string) {
  const ids = new Map<string, string>()
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return { ids, failed: false }
    const values: unknown = JSON.parse(raw)
    if (!Array.isArray(values)) return { ids, failed: true }
    // Keep recognizable reminders visible, but never rewrite a partially readable list.
    let failed = false
    for (const id of values) {
      if (typeof id !== 'string' || !id.trim()) {
        failed = true
        continue
      }
      // Keep the first spelling and position for detail requests and subsequent writes.
      const eventKey = publicIdKey(id)
      if (!ids.has(eventKey)) ids.set(eventKey, id)
    }
    return { ids, failed }
  } catch {
    return { ids, failed: true }
  }
}
