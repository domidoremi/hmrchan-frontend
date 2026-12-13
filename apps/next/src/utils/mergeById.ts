export function mergeById<T extends { id: string }>(existing: T[], incoming: T[]) {
  const seen = new Set(existing.map(({ id }) => id))
  const newItems: T[] = []
  for (const item of incoming) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    newItems.push(item)
  }
  return newItems.length ? [...existing, ...newItems] : existing
}
