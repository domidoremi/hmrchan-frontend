import { extractMediaIdFromUrl, getMediaStreamUrl } from '@/utils/mediaOptimizer'
import { probeImageStream } from '@/utils/mediaStreamProbe'

export function isVideoPost(postType?: string | null, duration?: number | null): boolean {
  const type = postType?.trim().toLowerCase()
  return (duration ?? 0) > 0 || type === 'video' || type === 'short' || type === 'live_replay'
}

export function shouldUpgradeThumbnailToOriginal({
  attempted,
  pending,
  highQualitySrc,
  thumbnailSize,
  duration,
  postType,
  naturalWidth,
  naturalHeight,
  renderedWidth,
  renderedHeight,
  pixelRatio = 1,
  fit = 'cover',
}: {
  attempted: boolean
  pending: boolean
  highQualitySrc: string | null
  thumbnailSize: string | undefined
  duration?: number | null | undefined
  postType?: string | null | undefined
  naturalWidth: number
  naturalHeight: number
  renderedWidth: number
  renderedHeight: number
  pixelRatio?: number
  fit?: 'cover' | 'contain'
}): boolean {
  if (attempted || pending || highQualitySrc || thumbnailSize !== 'large') return false
  if (isVideoPost(postType, duration)) return false

  if (!naturalWidth || !naturalHeight || !renderedWidth || !renderedHeight) return false
  const widthScale = renderedWidth / naturalWidth
  const heightScale = renderedHeight / naturalHeight
  const scale =
    fit === 'contain' ? Math.min(widthScale, heightScale) : Math.max(widthScale, heightScale)
  return scale * pixelRatio > 1.05
}

export async function resolveOriginalImageStream(
  thumbnailUrl: string,
  signal?: AbortSignal
): Promise<string | null> {
  const mediaId = extractMediaIdFromUrl(thumbnailUrl)
  if (!mediaId) return null

  const streamUrl = getMediaStreamUrl(mediaId)

  return probeImageStream(streamUrl, isImageStreamResponse, signal)
}

function isImageStreamResponse(contentType: string, bytes: Uint8Array): boolean {
  if (contentType.startsWith('image/')) return true
  if (contentType !== 'application/octet-stream' || bytes.length < 12) return false

  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  const isPng =
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  const isWebp =
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50

  return isJpeg || isPng || isWebp
}
