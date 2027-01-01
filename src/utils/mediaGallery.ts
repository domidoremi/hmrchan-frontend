import type { PostDetailResponse } from '@/api/postService'
import { normalizeMediaKind } from './mediaOptimizer'

// A cover can have an image MIME type without being a photo in the album.
export function auxiliaryFileRole(fileType?: string) {
  const role = typeof fileType === 'string' ? fileType.trim().toLowerCase() : ''
  return role === 'thumbnail' || role === 'subtitle' || role === 'metadata' ? role : null
}

// The gallery and its post-detail deep links must address the same ordered files.
export function normalizePostDetailGallery(post: PostDetailResponse): PostDetailResponse {
  if (!post.media_files?.length) return post

  const mediaFiles = post.media_files.flatMap((file) => {
    const id = typeof file?.id === 'string' ? file.id.trim() : ''
    if (!id || auxiliaryFileRole(file.file_type)) return []
    const raw = file.media_type ?? file.file_type
    const type = typeof raw === 'string' ? normalizeMediaKind(raw) : 'unknown'
    if (type === 'unknown') return []
    return [id === file.id && type === file.file_type ? file : { ...file, id, file_type: type }]
  })
  return { ...post, media_files: mediaFiles }
}

export function getAdjacentMediaPreloadIndexes(
  mediaCount: number,
  activeMediaIndex: number
): number[] {
  if (mediaCount <= 1) return []
  const next = (activeMediaIndex + 1) % mediaCount
  return mediaCount === 2 ? [next] : [next, (activeMediaIndex - 1 + mediaCount) % mediaCount]
}

// scrollIntoView also scrolls the dialog or page, moving the photo out of view.
export function revealActiveThumbnail(rail: HTMLElement | null) {
  const selected = rail?.querySelector('button[aria-pressed="true"]')?.getBoundingClientRect()
  if (!rail || !selected) return
  const bounds = rail.getBoundingClientRect()
  if (!bounds.width) return
  // Entry animations scale both rectangles, but scrollLeft uses layout pixels.
  const toLayout = rail.offsetWidth / bounds.width
  if (selected.left < bounds.left) rail.scrollLeft += (selected.left - bounds.left) * toLayout
  else if (selected.right > bounds.right)
    rail.scrollLeft += (selected.right - bounds.right) * toLayout
}
