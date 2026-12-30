export function collectUniqueItems<T>(
  sources: readonly T[][],
  limit: number,
  getId: (item: T) => string | null | undefined,
  excludedIds: Iterable<string> = []
): T[] {
  const seen = new Set(Array.from(excludedIds).filter(Boolean))
  const result: T[] = []

  for (const source of sources) {
    for (const item of source) {
      const id = getId(item)
      if (!id || seen.has(id)) continue
      seen.add(id)
      result.push(item)
      if (result.length >= limit) return result
    }
  }

  return result
}
