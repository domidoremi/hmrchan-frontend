import { normalizeAvatarUrl } from './avatarUrl'

let avatarSegmenter: Intl.Segmenter | undefined

export function resolveAvatarSrc(avatarUrl: string | null | undefined): string | undefined {
  return normalizeAvatarUrl(avatarUrl || undefined) || undefined
}

export function getAvatarFallbackLabel(...candidates: Array<string | null | undefined>): string {
  for (const candidate of candidates) {
    const normalized = candidate?.trim()
    if (!normalized) continue

    if (typeof Intl.Segmenter === 'function') {
      avatarSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })
      const [first] = avatarSegmenter.segment(normalized)
      if (first) return first.segment.toUpperCase()
    }

    const [firstCharacter] = normalized
    return firstCharacter?.toUpperCase() ?? '?'
  }

  return '?'
}
