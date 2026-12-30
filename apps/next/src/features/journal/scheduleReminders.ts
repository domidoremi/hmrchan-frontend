export function readScheduleReminders(key: string) {
  const ids = new Set<string>()
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return { ids, failed: false }
    const values: unknown = JSON.parse(raw)
    if (!Array.isArray(values)) return { ids, failed: true }
    // Keep recognizable reminders visible, but never rewrite a partially readable list.
    let failed = false
    for (const id of values) {
      if (typeof id === 'string' && id.trim()) ids.add(id)
      else failed = true
    }
    return { ids, failed }
  } catch {
    return { ids, failed: true }
  }
}
