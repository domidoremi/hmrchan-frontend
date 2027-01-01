import { resolveMediaSources, type MediaSourceLike } from './mediaOptimizer'

type GalleryItem = MediaSourceLike & { id?: string | null }

export function mediaSelectionKey(media: GalleryItem | null | undefined): string {
  if (!media) return ''
  if (media.id) return media.id
  const source = resolveMediaSources(media)
  return source.streamUrl || source.displayUrl || ''
}

export function resolveRefreshedMediaIndex(
  currentIndex: number,
  selectedKey: string | null | undefined,
  media: readonly GalleryItem[] | undefined
): number {
  if (!media?.length) return 0
  if (selectedKey?.trim() && mediaSelectionKey(media[currentIndex]) !== selectedKey) {
    const nextIndex = media.findIndex((item) => mediaSelectionKey(item) === selectedKey)
    if (nextIndex >= 0) return nextIndex
  }
  return Math.min(Math.max(currentIndex, 0), media.length - 1)
}
