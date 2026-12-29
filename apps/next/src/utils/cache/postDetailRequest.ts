import { ApiError } from '@/api/client'
import { publicIdKey } from '@/types/publicId'

const latestRequests = new Map<string, symbol>()

export async function fetchPostDetailWithCache<T>(
  postId: string,
  fetcher: () => Promise<T>,
  save: (data: T) => Promise<void> | undefined,
  invalidate: () => Promise<void>,
  canUpdate: () => boolean
): Promise<T> {
  const key = publicIdKey(postId)
  const request = Symbol()
  latestRequests.set(key, request)
  const isCurrent = () => latestRequests.get(key) === request && canUpdate()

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
    if (latestRequests.get(key) === request) latestRequests.delete(key)
  }
}
