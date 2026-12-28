import { ApiError } from '@/api/client'

const latestRequests = new Map<string, symbol>()

export async function fetchPostDetailWithInvalidation<T>(
  postId: string,
  fetcher: () => Promise<T>,
  invalidate: () => Promise<void>,
  canInvalidate: () => boolean
): Promise<T> {
  const request = Symbol()
  latestRequests.set(postId, request)

  try {
    return await fetcher()
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.status === 404 &&
      latestRequests.get(postId) === request &&
      canInvalidate()
    ) {
      await invalidate().catch((cacheError: unknown) => {
        console.warn('[postCache] Failed to remove a missing post from cache:', cacheError)
      })
    }
    throw error
  } finally {
    if (latestRequests.get(postId) === request) latestRequests.delete(postId)
  }
}
