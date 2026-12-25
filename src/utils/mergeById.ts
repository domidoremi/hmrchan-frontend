export function mergeById<T extends { id: string }>(
  existing: T[],
  incoming: T[],
  idKey: (id: string) => string = (id) => id
) {
  const seen = new Set(existing.map(({ id }) => idKey(id)))
  const newItems: T[] = []
  for (const item of incoming) {
    const key = idKey(item.id)
    if (seen.has(key)) continue
    seen.add(key)
    newItems.push(item)
  }
  return newItems.length ? [...existing, ...newItems] : existing
}
