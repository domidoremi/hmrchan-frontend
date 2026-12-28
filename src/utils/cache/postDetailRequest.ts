import { ApiError } from '@/api/client'

const latestRequests = new Map<string, symbol>()

export async function fetchPostDetailWithCache<T>(
  postId: string,
  fetcher: () => Promise<T>,
  save: (data: T) => Promise<void> | undefined,
  invalidate: () => Promise<void>,
  canUpdate: () => boolean
): Promise<T> {
  const request = Symbol()
  latestRequests.set(postId, request)
  const isCurrent = () => latestRequests.get(postId) === request && canUpdate()

  try {
    let data: T
    try {
      data = await fetcher()
    } catch (error) {
      if (error instanceof ApiError && error.status === 404 && isCurrent()) {
        await invalidate().catch((cacheError: unknown) => {
          console.warn('[postCache] Failed to remove a missing post from cache:', cacheError)
        })
      }
      throw error
    }
    if (isCurrent()) await save(data)
    return data
  } finally {
    if (latestRequests.get(postId) === request) latestRequests.delete(postId)
  }
}
