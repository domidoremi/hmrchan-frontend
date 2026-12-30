import { normalizeAvatarUrl } from './avatarUrl'

export function resolveAvatarSrc(avatarUrl: string | null | undefined): string | undefined {
  return normalizeAvatarUrl(avatarUrl || undefined) || undefined
}

export function getAvatarFallbackLabel(...candidates: Array<string | null | undefined>): string {
  for (const candidate of candidates) {
    const normalized = candidate?.trim()
    if (normalized) {
      const [firstGrapheme] =
        typeof Intl.Segmenter === 'function'
          ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(normalized)
          : []
      return (firstGrapheme?.segment ?? Array.from(normalized)[0] ?? '?').toUpperCase()
    }
  }

  return '?'
}
