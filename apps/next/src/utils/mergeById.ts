export function mergeById<T extends { id: string }>(
  existing: T[],
  incoming: T[],
  idKey: (id: string) => string = (id) => id
) {
  return mergeByKey(existing, incoming, (item) => idKey(item.id))
}

export function mergeByKey<T>(existing: T[], incoming: T[], keyOf: (item: T) => string) {
  const seen = new Set(existing.map(keyOf))
  const newItems: T[] = []
  for (const item of incoming) {
    const key = keyOf(item)
    if (seen.has(key)) continue
    seen.add(key)
    newItems.push(item)
  }
  return newItems.length ? [...existing, ...newItems] : existing
}
