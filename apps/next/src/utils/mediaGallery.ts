export function getAdjacentMediaPreloadIndexes(
  mediaCount: number,
  activeMediaIndex: number
): number[] {
  if (mediaCount <= 1) return []
  const next = (activeMediaIndex + 1) % mediaCount
  return mediaCount === 2 ? [next] : [next, (activeMediaIndex - 1 + mediaCount) % mediaCount]
}
