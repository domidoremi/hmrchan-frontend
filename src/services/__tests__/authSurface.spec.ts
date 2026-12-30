import { beforeEach, describe, expect, it, vi } from 'vitest'

const authMocks = vi.hoisted(() => ({
  useAuthStore: vi.fn(),
}))

vi.mock('@/stores/auth', () => ({
  useAuthStore: authMocks.useAuthStore,
}))

function createAuthStore() {
  return {
    user: null,
    isInitialized: false,
    setupAuthListener: vi.fn(() => vi.fn()),
  }
}

describe('authSurface', () => {
  beforeEach(() => {
    vi.resetModules()
    authMocks.useAuthStore.mockReset()
  })

  it('retries a failed auth store load while concurrent callers share the failed attempt', async () => {
    const store = createAuthStore()
    const loadError = new Error('Temporary auth store load failure')
    authMocks.useAuthStore.mockImplementationOnce(() => {
      throw loadError
    })
    authMocks.useAuthStore.mockReturnValueOnce(store)

    const { ensureAuthStoreLoaded } = await import('../authSurface')
    const firstLoad = ensureAuthStoreLoaded()
    const concurrentLoad = ensureAuthStoreLoaded()

    await expect(Promise.all([firstLoad, concurrentLoad])).rejects.toBe(loadError)
    await expect(ensureAuthStoreLoaded()).resolves.toBe(store)
    expect(authMocks.useAuthStore).toHaveBeenCalledTimes(2)
  })
})
