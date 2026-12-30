import { nextTick } from 'vue'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { favoriteService, FavoriteResponse } from '@/api/favoriteService'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { useFavoritesStore } from '@/stores/favorites'
import { useSettingsStore } from '@/stores/settings'
import { assertUuidV7String } from '@/types/publicId'

const api = vi.hoisted(() => ({
  list: vi.fn<typeof favoriteService.list>(),
  getSummary: vi.fn<typeof favoriteService.getSummary>(),
}))

vi.mock('@/api/favoriteService', () => ({ favoriteService: api }))

vi.mock('@/stores/settings', async () => {
  const { defineStore } = await import('pinia')
  const { ref } = await import('vue')
  return {
    useSettingsStore: defineStore('favorite-count-settings', () => ({
      settings: ref({ postsPerPage: 20 }),
    })),
  }
})

vi.mock('@/stores', async () => {
  const { defineStore } = await import('pinia')
  const { ref } = await import('vue')
  return {
    useFavoritesStore: () => useFavoritesStore(),
    useSettingsStore: () => useSettingsStore(),
    useAuthStore: defineStore('favorite-count-auth', () => ({
      isAuthenticated: ref(true),
      user: ref({ id: 'alice' }),
    })),
    useToastStore: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
  }
})

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('vue-router', async () => {
  const { ref } = await import('vue')
  const router = { currentRoute: ref({ fullPath: '/profile' }), push: vi.fn() }
  return { useRouter: () => router }
})
vi.mock('@/composables/useProtectedPageBootstrap', () => ({
  ensureProtectedPageReady: vi.fn().mockResolvedValue(true),
}))
vi.mock('@/composables/useInfiniteScroll', () => ({ useInfiniteScroll: vi.fn() }))
vi.mock('@/composables/useForwardedElementRef', async () => {
  const { ref } = await import('vue')
  return {
    useForwardedElementRef: () => ({ elementRef: ref(null), setElementRef: vi.fn() }),
  }
})
vi.mock('@/utils/date', () => ({ formatDate: (value: string) => value }))
vi.mock('@/utils/thumbnailPresentation', () => ({ cachePostThumbnailPreview: vi.fn() }))
vi.mock('@/components/profile/ProfileTabHeader.vue', () => ({
  default: {
    props: ['count'],
    template: '<div data-testid="favorites-header" :data-count="count" />',
  },
}))
vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: {
    props: ['count', 'total', 'loading'],
    emits: ['load-more'],
    template:
      '<button data-testid="load-more" :data-count="count" :data-total="total" :disabled="loading" @click="$emit(\'load-more\')">More</button>',
  },
}))
vi.mock('@/components/profile/ProfilePostPreviewCard.vue', () => ({
  default: {
    props: ['preview'],
    template: '<article class="favorite-preview-stub">{{ preview.title }}</article>',
  },
}))
vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: { template: '<div class="state-indicator-stub" />' },
}))
vi.mock('@/components/ui/Skeleton.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: { template: '<span />' },
}))

import ProfileFavoritesTab from '../ProfileFavoritesTab.vue'

type FavoritesPage = Awaited<ReturnType<typeof favoriteService.list>>
type Summary = Awaited<ReturnType<typeof favoriteService.getSummary>>
const unavailableSummaryOutcomes = ['missing', 'failure'] as const
const knownCountCases = [40, 0].flatMap((total) =>
  unavailableSummaryOutcomes.map((outcome) => ({ total, outcome }))
)
let pinia: Pinia
let wrapper: VueWrapper | undefined
let settleRequests: Array<() => void>

function controlledRequest<T>(fallback: T) {
  const request = Promise.withResolvers<T>()
  settleRequests.push(() => request.resolve(fallback))
  return request
}

function createPage(count: number, start: number, nextCursor: string): FavoritesPage {
  const items: FavoriteResponse[] = Array.from({ length: count }, (_, index) => {
    const suffix = String(start + index).padStart(12, '0')
    const postId = assertUuidV7String('01900001-0000-7000-8000-' + suffix)
    return {
      id: assertUuidV7String('01900000-0000-7000-8000-' + suffix),
      post_id: postId,
      created_at: '2026-12-01T00:00:00Z',
      post: { id: postId, title: 'Post ' + (start + index) },
    }
  })
  return { items, has_more: true, next_cursor: nextCursor }
}

function mountFavorites() {
  wrapper = mount(ProfileFavoritesTab, {
    global: {
      plugins: [pinia],
      mocks: { $t: (key: string) => key },
    },
  })
  return wrapper
}

function expectVisibleCounts(view: VueWrapper, total: number, rows: number) {
  expect
    .soft(view.get('[data-testid="favorites-header"]').attributes('data-count'))
    .toBe(String(total))
  expect.soft(view.get('[data-testid="load-more"]').attributes('data-total')).toBe(String(total))
  expect(view.get('[data-testid="load-more"]').attributes('data-count')).toBe(String(rows))
  expect(view.findAll('.favorite-preview-stub')).toHaveLength(rows)
}

function expectListRequest(call: number, limit: number, cursor: string | null) {
  expect(api.list).toHaveBeenNthCalledWith(
    call,
    { limit, cursor },
    { signal: expect.any(AbortSignal), skipErrorToast: true }
  )
}

describe('ProfileFavoritesTab count integration', () => {
  beforeEach(() => {
    api.list.mockReset()
    api.getSummary.mockReset()
    settleRequests = []
    pinia = createPinia()
    setActivePinia(pinia)
    transitionAuthSessionScope('alice')
  })

  afterEach(async () => {
    // Settle controlled requests even when an unrelated wiring assertion fails.
    settleRequests.forEach((settle) => settle())
    await flushPromises()
    wrapper?.unmount()
    wrapper = undefined
    disposePinia(pinia)
  })

  it.each(knownCountCases)(
    'preserves known total $total through a page-size reset with a $outcome summary',
    async ({ total, outcome }) => {
      const replacement = createPage(3, 10, 'reset-next')
      const resetList = controlledRequest(replacement)
      const resetSummary = controlledRequest<Summary>({})
      api.list.mockResolvedValueOnce(createPage(2, 1, 'initial-next'))
      api.list.mockReturnValueOnce(resetList.promise)
      api.getSummary.mockResolvedValueOnce({ favorites_count: total })
      api.getSummary.mockReturnValueOnce(resetSummary.promise)

      const view = mountFavorites()
      const store = useFavoritesStore()
      await flushPromises()

      expectListRequest(1, 20, null)
      expect(api.getSummary).toHaveBeenCalledTimes(1)
      expect(api.getSummary).toHaveBeenLastCalledWith({ skipErrorToast: true })
      expect(store.total).toBe(total)
      expectVisibleCounts(view, total, 2)

      // Exercise the real store watcher, not a direct refresh call.
      useSettingsStore().settings.postsPerPage = 30
      await nextTick()
      expect(api.list).toHaveBeenCalledTimes(2)
      expectListRequest(2, 30, null)
      expect(api.getSummary).toHaveBeenCalledTimes(1)
      expect(store.isLoading).toBe(true)
      expect.soft(store.total).toBe(total)
      expectVisibleCounts(view, total, 2)

      resetList.resolve(replacement)
      await flushPromises()
      expect(store.items.map((item) => item.id)).toEqual(replacement.items.map((item) => item.id))
      expect(api.getSummary).toHaveBeenCalledTimes(2)
      expect(store.isLoading).toBe(false)
      expect.soft(store.total).toBe(total)
      expectVisibleCounts(view, total, 3)

      if (outcome === 'failure') resetSummary.reject(new Error('Summary unavailable'))
      else resetSummary.resolve({})
      await flushPromises()
      expect.soft(store.total).toBe(total)
      expectVisibleCounts(view, total, 3)

      // A later authoritative summary must still replace the preserved value.
      api.list.mockResolvedValueOnce(createPage(1, 20, 'positive-next'))
      api.getSummary.mockResolvedValueOnce({ total: 24 })
      await store.fetchFavorites(true)
      await flushPromises()
      expectListRequest(3, 30, null)
      expect(api.getSummary).toHaveBeenCalledTimes(3)
      expect(store.total).toBe(24)
      expectVisibleCounts(view, 24, 1)
    }
  )

  it.each(unavailableSummaryOutcomes)(
    'keeps unknown totals reactive across pagination and a page-size reset with a %s summary',
    async (outcome) => {
      const initialSummary = controlledRequest<Summary>({})
      const replacement = createPage(3, 10, 'reset-next')
      const resetList = controlledRequest(replacement)
      const resetSummary = controlledRequest<Summary>({})
      api.list.mockResolvedValueOnce(createPage(2, 1, 'initial-next'))
      api.list.mockResolvedValueOnce(createPage(2, 3, 'pagination-next'))
      api.list.mockReturnValueOnce(resetList.promise)
      api.getSummary.mockReturnValueOnce(initialSummary.promise)
      api.getSummary.mockReturnValueOnce(resetSummary.promise)

      const view = mountFavorites()
      const store = useFavoritesStore()
      await flushPromises()
      expectListRequest(1, 20, null)
      expect(api.getSummary).toHaveBeenCalledTimes(1)
      expect(store.total).toBeNull()
      expectVisibleCounts(view, 2, 2)

      initialSummary.reject(new Error('Initial summary unavailable'))
      await flushPromises()
      expect.soft(store.total).toBeNull()
      expectVisibleCounts(view, 2, 2)

      await view.get('[data-testid="load-more"]').trigger('click')
      await flushPromises()
      expect(api.list).toHaveBeenCalledTimes(2)
      expectListRequest(2, 20, 'initial-next')
      expect(api.getSummary).toHaveBeenCalledTimes(1)
      expect.soft(store.total).toBeNull()
      expectVisibleCounts(view, 4, 4)

      useSettingsStore().settings.postsPerPage = 30
      await nextTick()
      expect(api.list).toHaveBeenCalledTimes(3)
      expectListRequest(3, 30, null)
      expect(api.getSummary).toHaveBeenCalledTimes(1)
      expect(store.isLoading).toBe(true)
      expect.soft(store.total).toBeNull()
      expectVisibleCounts(view, 4, 4)

      resetList.resolve(replacement)
      await flushPromises()
      expect(store.items.map((item) => item.id)).toEqual(replacement.items.map((item) => item.id))
      expect(api.getSummary).toHaveBeenCalledTimes(2)
      expect(store.isLoading).toBe(false)
      expect.soft(store.total).toBeNull()
      expectVisibleCounts(view, 3, 3)

      if (outcome === 'failure') resetSummary.reject(new Error('Reset summary unavailable'))
      else resetSummary.resolve({})
      await flushPromises()
      expect.soft(store.total).toBeNull()
      expectVisibleCounts(view, 3, 3)
    }
  )
})
