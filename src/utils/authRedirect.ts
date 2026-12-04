import { isSafeRedirect } from '@/utils/security'

function normalizeInternalPath(url: URL): string {
  const normalized = `${url.pathname}${url.search}${url.hash}`
  return normalized || '/'
}

function isAuthCallbackTarget(target: string): boolean {
  try {
    const parsed = new URL(target, window.location.origin)
    return (
      parsed.origin === window.location.origin && /^\/auth\/callback\/?$/i.test(parsed.pathname)
    )
  } catch {
    return false
  }
}

export function resolveAuthRedirectTarget(
  candidate: string | null | undefined,
  fallback = '/'
): string {
  // A completed authentication flow must not resume its handoff-only callback page.
  const safeFallback = isSafeRedirect(fallback) && !isAuthCallbackTarget(fallback) ? fallback : '/'

  if (!candidate || !isSafeRedirect(candidate) || isAuthCallbackTarget(candidate)) {
    return safeFallback
  }

  if (candidate.startsWith('/') && !candidate.startsWith('//')) {
    return candidate
  }

  try {
    const parsed = new URL(candidate, window.location.origin)
    if (parsed.origin === window.location.origin) {
      return normalizeInternalPath(parsed)
    }
  } catch {
    return safeFallback
  }

  return safeFallback
}
