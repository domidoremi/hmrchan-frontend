import { normalizeAvatarUrl } from './avatarUrl'

export function resolveAvatarSrc(avatarUrl: string | null | undefined): string | undefined {
  return normalizeAvatarUrl(avatarUrl || undefined) || undefined
}

export function getAvatarFallbackLabel(...candidates: Array<string | null | undefined>): string {
  for (const candidate of candidates) {
    const normalized = candidate?.trim()
    if (normalized) {
      const [firstCharacter] = normalized
      return firstCharacter?.toUpperCase() ?? '?'
    }
  }

  return '?'
}
