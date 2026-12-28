import { getCurrentScope, onScopeDispose, ref, shallowRef } from 'vue'
import { ApiError } from '@/api/client'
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

function toError(err: unknown): Error {
  if (err instanceof Error) return err
  if (typeof err === 'string') return new Error(err)
  return new Error('Unknown error occurred')
}

function useCurrentLoad() {
  let generation = 0
  let active = true

  if (getCurrentScope()) {
    onScopeDispose(() => {
      active = false
    })
  }

  return () => {
    const request = ++generation
    return () => active && request === generation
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
  isCurrent: () => boolean,
  requestConfig?: CachedLoadConfig,
  onCached?: (data: T) => void
): Promise<LoadResult<T>> {
  const { revalidate = true, onStale, onUpdate, shouldUseStaleOnError } = options
  const previousTotal = totalRef?.value
  let cached: Awaited<ReturnType<typeof getCached>> = null

  try {
    requestConfig?.signal?.throwIfAborted()
    if (isCurrent()) {
      state.value.error = null
      state.value.loading = false
      state.value.revalidating = false
    }

    const entry = await getCached(params)
    requestConfig?.signal?.throwIfAborted()

    if (entry) {
      if (isCurrent()) {
        dataRef.value = entry.data
        if (totalRef && entry.total !== undefined) {
          totalRef.value = entry.total
        }
        state.value.source = 'cache'
        onCached?.(entry.data)
      }

      cached = entry
      if (!revalidate) {
        return {
          data: cached.data,
          total: cached.total ?? previousTotal,
          meta: cached.meta,
          fromCache: true,
        }
      }
    }

    if (isCurrent()) {
      state.value.loading = !cached
      state.value.revalidating = Boolean(cached)
    }

    const result = requestConfig ? await fetchFn(params, requestConfig) : await fetchFn(params)
    requestConfig?.signal?.throwIfAborted()

    if (isCurrent()) await setCache?.(params, result.data, result.total, result.meta)
    requestConfig?.signal?.throwIfAborted()

    if (isCurrent()) {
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
    requestConfig?.signal?.throwIfAborted()
    const canUseStaleCache = shouldUseStaleOnError ? shouldUseStaleOnError(err) : true
    if (cached && canUseStaleCache) {
      if (isCurrent()) {
        state.value.source = 'cache'
        state.value.error = null
        onStale?.()
      }
      return {
        data: cached.data,
        total: cached.total ?? previousTotal,
        meta: cached.meta,
        fromCache: true,
      }
    }
    if (isCurrent()) state.value.error = toError(err)
    throw err
  } finally {
    if (isCurrent()) {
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
  const beginLoad = useCurrentLoad()
  const state = ref<FetchState>({
    loading: false,
    revalidating: false,
    error: null,
    source: null,
  })

  async function load(params: Record<string, unknown> = {}, requestConfig?: CachedLoadConfig) {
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
      beginLoad(),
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
    shouldUseStaleOnError: options.shouldUseStaleOnError ?? shouldUseStalePostDetailOnError,
  }
  const data = shallowRef<T | null>(null)
  const beginLoad = useCurrentLoad()
  const state = ref<FetchState>({
    loading: false,
    revalidating: false,
    error: null,
    source: null,
  })

  async function load(
    uuid: string,
    requestConfig?: CachedLoadConfig,
    onCached?: (post: T) => void
  ) {
    const isCurrent = beginLoad()
    return loadWithCache(
      uuid,
      async (id) => {
        const cached = await postCache.getPostEntity(id)
        return cached ? { data: cached as T } : null
      },
      async (id, config) => ({
        data: await fetchPostDetailWithCache(
          id,
          () => (config ? fetchFn(id, config) : fetchFn(id)),
          (fresh) => postCache.setPostEntity(id, fresh),
          () => postCache.deletePostEntity(id),
          () => isCurrent() && !config?.signal?.aborted
        ),
      }),
      null,
      state,
      data as { value: T },
      null,
      cacheOptions,
      isCurrent,
      requestConfig,
      onCached
    )
  }

  async function invalidate(uuid: string) {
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
  return !(error instanceof ApiError && error.status === 404)
}
