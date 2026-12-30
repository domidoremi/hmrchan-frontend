import { shouldDiscardPostDetail, trackPostEntityRefresh } from './postEntityRefresh'

export async function fetchPostDetailWithCache<T>(
  postId: string,
  fetcher: () => Promise<T>,
  save: (data: T) => Promise<void> | undefined,
  invalidate: () => Promise<void>,
  canUpdate: () => boolean
): Promise<T> {
  const refresh = trackPostEntityRefresh(postId)
  refresh.start()
  const isCurrent = () => refresh.isCurrent() && canUpdate()
  try {
    let data: T
    try {
      data = await fetcher()
    } catch (error) {
      if (shouldDiscardPostDetail(error) && isCurrent()) {
        await invalidate().catch((cacheError: unknown) => {
          console.warn('[postCache] Failed to remove an unavailable post from cache:', cacheError)
        })
      }
      throw error
    }
    if (isCurrent()) {
      try {
        await save(data)
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error
        // A fresh response remains usable when optional persistence fails.
      }
    }
    return data
  } finally {
    refresh.dispose()
  }
}
