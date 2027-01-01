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
