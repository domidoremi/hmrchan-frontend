import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, number>) => {
      if (key === 'common.showing') {
        return `Showing ${params?.['count'] ?? 0} / ${params?.['total'] ?? 0}`
      }
      if (key === 'common.loadedCount') return `Loaded ${params?.['count'] ?? 0}`
      if (key === 'common.loadMore') return 'Load More'
      if (key === 'common.loadingMore') return 'Loading more...'
      if (key === 'common.scrollToLoad') return 'Keep scrolling'
      if (key === 'common.noMoreItems') return 'No more items'
      if (key === 'common.loading') return 'Loading...'
      return key
    },
  }),
}))
import { createApp, defineComponent, h, type App } from 'vue'
import LoadMoreSection from '../LoadMoreSection.vue'

type LoadMoreSectionProps = InstanceType<typeof LoadMoreSection>['$props']

const mountedApps: Array<{ app: App; host: HTMLDivElement }> = []
const loadMoreSectionSource = readFileSync(
  resolve(process.cwd(), 'src/components/ui/LoadMoreSection.vue'),
  'utf8'
)

function mountLoadMoreSection(props: LoadMoreSectionProps) {
  const host = document.createElement('div')
  document.body.appendChild(host)

  const app = createApp(
    defineComponent({
      setup() {
        return () => h(LoadMoreSection, props)
      },
    })
  )

  app.mount(host)
  mountedApps.push({ app, host })
  return host
}

afterEach(() => {
  vi.unstubAllGlobals()
  while (mountedApps.length > 0) {
    const entry = mountedApps.pop()
    entry?.app.unmount()
    entry?.host.remove()
  }
})

describe('LoadMoreSection', () => {
  it('does not invent a total or percentage for cursor-only feeds', () => {
    const host = mountLoadMoreSection({ count: 24, hasMore: true })
    expect(host.querySelector('.progress-value')).toBeNull()
    expect(host.querySelector('.progress-track')).toBeNull()
    expect(host.querySelector('.load-more-btn')).not.toBeNull()
  })

  it.each([0, 12, 24])(
    'uses the loaded count when total %i conflicts with a next page',
    (total) => {
      const host = mountLoadMoreSection({ count: 24, total, hasMore: true })
      expect(host.querySelector('.progress-label')?.textContent).toBe('Loaded 24')
      expect(host.querySelector('.progress-value')).toBeNull()
      expect(host.querySelector('.progress-track')).toBeNull()
    }
  )

  it('reserves 100% for the final page even when rounding would indicate completion', () => {
    const pending = mountLoadMoreSection({ count: 999, total: 1000, hasMore: true })
    expect(pending.querySelector('.progress-value')?.textContent).toBe('99%')
    expect(pending.querySelector('.progress-label')?.textContent).toBe('Showing 999 / 1000')
    const done = mountLoadMoreSection({ count: 1000, total: 1000, hasMore: false })
    expect(done.querySelector('.progress-value')?.textContent).toBe('100%')
    expect(done.textContent).toContain('No more items')
  })

  it('offers only the button on manual lists and keeps the retry status available', () => {
    const loadMore = vi.fn()
    const host = mountLoadMoreSection({
      count: 12,
      hasMore: true,
      errorMessage: null,
      'onLoad-more': loadMore,
    })
    expect(host.textContent).not.toContain('Keep scrolling')
    expect(host.querySelector('.scroll-sentinel')).toBeNull()
    expect(host.querySelector('[role="status"]')).not.toBeNull()
    host.querySelector<HTMLButtonElement>('.load-more-btn')?.click()
    expect(loadMore).toHaveBeenCalledExactlyOnceWith()
  })

  it.each([false, true])(
    'blocks busy actions with preserveButtonFocus=%s',
    (preserveButtonFocus) => {
      const onLoadMore = vi.fn()
      const host = mountLoadMoreSection({
        count: 12,
        hasMore: true,
        loading: true,
        preserveButtonFocus,
        'onLoad-more': onLoadMore,
      })
      const button = host.querySelector<HTMLButtonElement>('.load-more-btn')
      expect(button?.disabled).toBe(!preserveButtonFocus)
      expect(button?.getAttribute('aria-busy')).toBe('true')
      button?.click()
      expect(onLoadMore).not.toHaveBeenCalled()
    }
  )

  it('renders a single manual load-more action and a scroll hint for an observed list', () => {
    vi.stubGlobal('IntersectionObserver', vi.fn())
    const sentinelRef = vi.fn()
    const host = mountLoadMoreSection({
      count: 12,
      total: 48,
      hasMore: true,
      loading: false,
      sentinelRef,
    })

    expect(sentinelRef).toHaveBeenCalledWith(host.querySelector('.scroll-sentinel'))
    expect(host.querySelector('.ghost-action')).toBeNull()
    expect(host.querySelectorAll('.load-more-btn')).toHaveLength(1)
    expect(host.textContent).toContain('Keep scrolling')
    expect(host.textContent).toContain('Load More')
  })

  it('keeps the manual action without a scroll hint when observation is unavailable', () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    const host = mountLoadMoreSection({ count: 12, hasMore: true, sentinelRef: vi.fn() })
    expect(host.textContent).not.toContain('Keep scrolling')
    expect(host.querySelector('.load-more-btn')).not.toBeNull()
  })

  it('keeps the animated progress glow clipped inside the progress fill', () => {
    const host = mountLoadMoreSection({
      count: 12,
      total: 48,
      hasMore: true,
      loading: false,
    })

    const fill = host.querySelector('.progress-fill')
    const glow = host.querySelector('.progress-glow')

    expect(fill).toBeInstanceOf(HTMLElement)
    expect(glow).toBeInstanceOf(HTMLElement)
    expect(loadMoreSectionSource).toContain('overflow: hidden')
    expect(loadMoreSectionSource).toContain('inset-inline-start: 0')
    expect(loadMoreSectionSource).not.toContain('translateX(-30%)')
  })
})
