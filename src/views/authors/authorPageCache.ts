import { cacheStats } from '@/utils/cache/cacheStats'

// An IndexedDB upgrade can be blocked by another tab indefinitely.
const CACHE_READ_LIMIT_MS = 1000

export async function tryAuthorCache<T>(operation: () => Promise<T>): Promise<T | undefined> {
  try {
    return await operation()
  } catch {
    cacheStats.recordError('AUTHOR_PAGE')
    return undefined
  }
}

export function readAuthorCache<T>(
  signal: AbortSignal,
  read: () => Promise<T>
): Promise<T | undefined> {
  if (signal.aborted) return Promise.resolve(undefined)
  return new Promise((resolve) => {
    let settled = false
    const finish = (value?: T) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      resolve(value)
    }
    const cancel = () => finish()
    const timer = setTimeout(cancel, CACHE_READ_LIMIT_MS)
    signal.addEventListener('abort', cancel, { once: true })
    void tryAuthorCache(read).then(finish)
  })
}
