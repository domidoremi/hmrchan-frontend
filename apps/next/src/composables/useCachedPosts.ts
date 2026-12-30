import { getCurrentScope, onScopeDispose, ref, shallowRef } from 'vue'
import { publicIdKey } from '@/types/publicId'
import {
  isPostAccessDenied,
  shouldDiscardPostDetail,
  trackPostEntityRefresh,
} from '@/utils/cache/postEntityRefresh'
import { postCache } from '@/utils/cache'
import { fetchPostDetailWithCache } from '@/utils/cache/postDetailRequest'

interface UseCachedPostsOptions {
  revalidate?: boolean

  onStale?: () => void

  onUpdate?: () => void

  shouldUseStaleOnError?: (error: unknown) => boolean
}

interface FetchState {
  loading: boolean

  revalidating: boolean

  error: Error | null

  source: 'cache' | 'network' | null
}

interface LoadResult<T> {
  data: T
  total?: number | undefined
  meta?: Record<string, unknown> | undefined
  fromCache: boolean
}

interface CachedLoadConfig {
  signal?: AbortSignal
}

interface ActivePostLoad {
  isCurrent: boolean
  onInvalidate: () => void
}

const activePostLoads = new Map<string, Set<ActivePostLoad>>()

function trackPostLoad(id: string, onInvalidate: () => void) {
  const uuid = publicIdKey(id)
  const activeLoads = activePostLoads.get(uuid) ?? new Set<ActivePostLoad>()
  const load: ActivePostLoad = { isCurrent: true, onInvalidate }
  activeLoads.add(load)
  activePostLoads.set(uuid, activeLoads)

  return {
    isCurrent: () => load.isCurrent,
    dispose: () => {
      load.isCurrent = false
      activeLoads.delete(load)
      if (activeLoads.size === 0 && activePostLoads.get(uuid) === activeLoads) {
        activePostLoads.delete(uuid)
      }
    },
  }
}

function invalidatePostLoads(id: string) {
  const uuid = publicIdKey(id)
  const activeLoads = activePostLoads.get(uuid)
  if (!activeLoads) return

  for (const load of activeLoads) {
    load.isCurrent = false
    load.onInvalidate()
  }

  activeLoads.clear()
  if (activePostLoads.get(uuid) === activeLoads) {
    activePostLoads.delete(uuid)
  }
}

function toError(err: unknown): Error {
  if (err instanceof Error) return err
  if (typeof err === 'string') return new Error(err)
  return new Error('Unknown error occurred')
}

function createRequestTracker(state: { value: FetchState }) {
  let requestToken = 0
  let disposed = false

  if (getCurrentScope()) {
    onScopeDispose(() => {
      disposed = true
      state.value.loading = false
      state.value.revalidating = false
    })
  }

  return () => {
    const token = ++requestToken
    return () => !disposed && token === requestToken
  }
}

async function loadWithCache<T, P>(
  params: P,
  getCached: (
    params: P
  ) => Promise<{ data: T; total?: number; meta?: Record<string, unknown> } | null>,
  fetchFn: (
    params: P,
    config?: CachedLoadConfig
  ) => Promise<{ data: T; total?: number; meta?: Record<string, unknown> }>,
  setCache:
    ((params: P, data: T, total?: number, meta?: Record<string, unknown>) => Promise<void>) | null,
  state: { value: FetchState },
  dataRef: { value: T },
  totalRef: { value: number } | null,
  options: UseCachedPostsOptions,
  isCurrentRequest: () => boolean,
  requestConfig?: CachedLoadConfig,
  onCached?: (data: T) => void
): Promise<LoadResult<T>> {
  const { revalidate = true, onStale, onUpdate, shouldUseStaleOnError } = options
  const previousTotal = totalRef?.value
  let cached: Awaited<ReturnType<typeof getCached>> = null
  let fetching = false

  function ensureCurrentRequest() {
    if (!isCurrentRequest() || requestConfig?.signal?.aborted) {
      throw new DOMException('Cached load was cancelled', 'AbortError')
    }
  }

  ensureCurrentRequest()
  state.value.error = null
  state.value.loading = true
  state.value.revalidating = false
  try {
    cached = await getCached(params)
    ensureCurrentRequest()

    if (cached) {
      dataRef.value = cached.data
      if (totalRef && cached.total !== undefined) {
        totalRef.value = cached.total
      }
      state.value.source = 'cache'
      onCached?.(cached.data)

      if (!revalidate) {
        return {
          data: cached.data,
          total: cached.total,
          meta: cached.meta,
          fromCache: true,
        }
      }

      state.value.loading = false
      state.value.revalidating = true
    }

    ensureCurrentRequest()
    fetching = true
    const result = requestConfig ? await fetchFn(params, requestConfig) : await fetchFn(params)
    fetching = false
    ensureCurrentRequest()

    try {
      await setCache?.(params, result.data, result.total, result.meta)
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error
      // Optional cache persistence must not discard a successful network response.
    }
    ensureCurrentRequest()

    if (isCurrentRequest()) {
      dataRef.value = result.data
      if (totalRef && result.total !== undefined) {
        totalRef.value = result.total
      }
      state.value.source = 'network'
      onUpdate?.()
    }

    return {
      data: result.data,
      total: result.total ?? cached?.total ?? previousTotal,
      meta: result.meta,
      fromCache: false,
    }
  } catch (err) {
    ensureCurrentRequest()
    const canUseStaleCache =
      fetching &&
      !(err instanceof Error && err.name === 'AbortError') &&
      (shouldUseStaleOnError ? shouldUseStaleOnError(err) : true)
    if (cached && canUseStaleCache) {
      dataRef.value = cached.data
      if (totalRef && cached.total !== undefined) {
        totalRef.value = cached.total
      }
      state.value.source = 'cache'
      state.value.error = null
      onStale?.()
      return {
        data: cached.data,
        total: cached.total ?? previousTotal,
        meta: cached.meta,
        fromCache: true,
      }
    }
    if (isCurrentRequest()) state.value.error = toError(err)
    throw err
  } finally {
    if (isCurrentRequest()) {
      state.value.loading = false
      state.value.revalidating = false
    }
  }
}

export function useCachedPostList<T>(
  fetchFn: (
    params: Record<string, unknown>,
    config?: CachedLoadConfig
  ) => Promise<{ data: T[]; total?: number; meta?: Record<string, unknown> }>,
  options: UseCachedPostsOptions = {}
) {
  const data = shallowRef<T[]>([])
  const total = ref(0)
  const state = ref<FetchState>({
    loading: false,
    revalidating: false,
    error: null,
    source: null,
  })
  const startRequest = createRequestTracker(state)

  async function load(params: Record<string, unknown> = {}, requestConfig?: CachedLoadConfig) {
    if (requestConfig?.signal?.aborted) {
      throw new DOMException('Cached load was cancelled', 'AbortError')
    }

    const result = await loadWithCache(
      params,
      async (p) => {
        const cached = await postCache.getList(p)
        if (!cached) return null

        if (!Array.isArray(cached.data)) {
          return null
        }

        return {
          data: cached.data as T[],
          total: cached.total,
          ...(cached.meta === undefined ? {} : { meta: cached.meta }),
        }
      },
      fetchFn,
      async (p, d, t, meta) => {
        await postCache.setList(
          p,
          d as Array<{ uuid?: string; id?: string }>,
          t ?? 0,
          undefined,
          meta
        )
      },
      state,
      data,
      total,
      options,
      startRequest(),
      requestConfig
    )
    return result
  }

  function clearCache() {
    return postCache.clearLists()
  }

  return {
    data,
    total,
    state,
    load,
    clearCache,
  }
}

export function useCachedPost<T>(
  fetchFn: (uuid: string, config?: CachedLoadConfig) => Promise<T>,
  options: UseCachedPostsOptions = {}
) {
  const cacheOptions = {
    ...options,
    shouldUseStaleOnError: (error: unknown) =>
      shouldUseStalePostDetailOnError(error) && (options.shouldUseStaleOnError?.(error) ?? true),
  }
  const data = shallowRef<T | null>(null)
  const state = ref<FetchState>({
    loading: false,
    revalidating: false,
    error: null,
    source: null,
  })
  const startRequest = createRequestTracker(state)

  async function load(
    uuid: string,
    requestConfig?: CachedLoadConfig,
    onCached?: (post: T) => void
  ) {
    requestConfig?.signal?.throwIfAborted()
    const isCurrentRequest = startRequest()
    const postLoad = trackPostLoad(uuid, () => {
      if (isCurrentRequest()) {
        state.value.loading = false
        state.value.revalidating = false
      }
    })
    const refresh = trackPostEntityRefresh(uuid)
    const isCurrent = () => isCurrentRequest() && postLoad.isCurrent()
    try {
      return await loadWithCache(
        uuid,
        async (id) => {
          const cached = await postCache.getPostEntity(id)
          return cached ? { data: cached as T } : null
        },
        async (id, config) => {
          try {
            return {
              data: await fetchPostDetailWithCache(
                id,
                () => (config ? fetchFn(id, config) : fetchFn(id)),
                (fresh) => postCache.setPostEntity(id, fresh),
                () => postCache.deletePostEntity(id),
                () => isCurrent() && refresh.isActive() && !config?.signal?.aborted
              ),
            }
          } catch (error) {
            if (isPostAccessDenied(error) && isCurrent() && !config?.signal?.aborted) {
              data.value = null
              state.value.source = null
            }
            throw error
          }
        },
        null,
        state,
        data as { value: T },
        null,
        cacheOptions,
        isCurrent,
        requestConfig,
        onCached
      )
    } finally {
      refresh.dispose()
      postLoad.dispose()
    }
  }

  async function invalidate(uuid: string) {
    invalidatePostLoads(uuid)
    await postCache.deletePostEntity(uuid)
  }

  return {
    data,
    state,
    load,
    invalidate,
  }
}

export function shouldUseStalePostDetailOnError(error: unknown): boolean {
  return !shouldDiscardPostDetail(error) && !(error instanceof Error && error.name === 'AbortError')
}
