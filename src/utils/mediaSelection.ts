export function resolveRefreshedMediaIndex(
  currentIndex: number,
  selectedId: string | null | undefined,
  media: readonly { id: string }[] | undefined
): number {
  if (!media?.length) return 0
  if (
    typeof selectedId === 'string' &&
    selectedId.trim() &&
    media[currentIndex]?.id !== selectedId
  ) {
    const nextIndex = media.findIndex((item) => item.id === selectedId)
    if (nextIndex >= 0) return nextIndex
  }
  return Math.min(Math.max(currentIndex, 0), media.length - 1)
}
