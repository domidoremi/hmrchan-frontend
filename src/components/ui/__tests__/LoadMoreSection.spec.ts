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
import { createApp, defineComponent, h, nextTick, reactive, type App } from 'vue'
import LoadMoreSection from '../LoadMoreSection.vue'

type LoadMoreSectionProps = InstanceType<typeof LoadMoreSection>['$props']
type LoadMoreSectionState = {
  -readonly [Key in keyof LoadMoreSectionProps]: LoadMoreSectionProps[Key]
}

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

  it.each([0, 12, 24])('keeps the loaded count when a total of %i contradicts hasMore', (total) => {
    const host = mountLoadMoreSection({ count: 24, total, hasMore: true })
    expect(host.querySelector('.progress-label')?.textContent).toBe('Loaded 24')
    expect(host.querySelector('.progress-value')).toBeNull()
    expect(host.querySelector('.progress-track')).toBeNull()
  })

  it('reserves 100% for the last page even when rounding near the end', () => {
    const pending = mountLoadMoreSection({ count: 999, total: 1000, hasMore: true })
    expect(pending.querySelector('.progress-label')?.textContent).toBe('Showing 999 / 1000')
    expect(pending.querySelector('.progress-value')?.textContent).toBe('99%')

    const complete = mountLoadMoreSection({ count: 1000, total: 1000, hasMore: false })
    expect(complete.querySelector('.progress-value')?.textContent).toBe('100%')
  })

  it('offers only the button when scrolling cannot load the next page', () => {
    const onLoadMore = vi.fn()
    const host = mountLoadMoreSection({
      count: 12,
      hasMore: true,
      errorMessage: null,
      'onLoad-more': onLoadMore,
    })

    expect(host.textContent).not.toContain('Keep scrolling')
    expect(host.querySelector('.scroll-sentinel')).toBeNull()
    expect(host.querySelector('[role="status"]')?.textContent).toBe('')
    host.querySelector<HTMLButtonElement>('.load-more-btn')?.click()
    expect(onLoadMore).toHaveBeenCalledOnce()
  })

  it('keeps loading and retry feedback visible without a scroll observer', () => {
    const busy = mountLoadMoreSection({ count: 12, hasMore: true, loading: true })
    expect(busy.querySelector('.sentinel-loading')?.textContent).toContain('Loading more...')

    const failed = mountLoadMoreSection({ count: 12, hasMore: true, errorMessage: 'Try again' })
    expect(failed.querySelector('[role="status"]')?.textContent).toBe('Try again')
    expect(failed.querySelector('.load-more-btn')?.textContent).toContain('common.retry')
  })

  it('keeps the focused action available through loading and a retry without duplicate requests', async () => {
    const props = reactive<LoadMoreSectionState>({
      count: 12,
      hasMore: true,
      loading: false,
      errorMessage: null,
    })
    const onLoadMore = vi.fn(() => {
      props.loading = true
    })
    props['onLoad-more'] = onLoadMore
    const host = mountLoadMoreSection(props)
    const button = host.querySelector<HTMLButtonElement>('.load-more-btn')
    if (!button) throw new Error('Missing load-more action')

    button.focus()
    button.click()
    await nextTick()

    expect(host.querySelector('.load-more-btn')).toBe(button)
    expect(document.activeElement).toBe(button)
    expect(button.disabled).toBe(false)
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(button.textContent).toContain('Loading more...')
    button.click()
    expect(onLoadMore).toHaveBeenCalledOnce()

    props.loading = false
    props.errorMessage = 'Try again'
    await nextTick()

    expect(host.querySelector('.load-more-btn')).toBe(button)
    expect(document.activeElement).toBe(button)
    expect(button.getAttribute('aria-disabled')).toBeNull()
    expect(button.getAttribute('aria-busy')).toBeNull()
    expect(button.textContent).toContain('common.retry')
    button.click()
    await nextTick()

    expect(onLoadMore).toHaveBeenCalledTimes(2)
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(button.textContent).toContain('Loading more...')
  })

  it.each([null, 'Try again'])(
    'does not move focus back when loading finishes with error %s',
    async (errorMessage) => {
      const props = reactive<LoadMoreSectionState>({
        count: 12,
        hasMore: true,
        loading: false,
        errorMessage: null,
      })
      const host = mountLoadMoreSection(props)
      const button = host.querySelector<HTMLButtonElement>('.load-more-btn')
      if (!button) throw new Error('Missing load-more action')
      const outside = document.createElement('button')
      host.appendChild(outside)

      button.focus()
      props.loading = true
      await nextTick()
      outside.focus()
      props.loading = false
      props.errorMessage = errorMessage
      await nextTick()

      expect(document.activeElement).toBe(outside)
    }
  )

  it('renders a single manual load-more action and a scroll hint for observed lists', () => {
    vi.stubGlobal('IntersectionObserver', class {})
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
