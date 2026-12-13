import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { usePreferredPageSize, type PreferredPageSizeOptions } from '../usePreferredPageSize'

const settings = ref({ postsPerPage: 40 })
vi.mock('@/stores', () => ({ useSettingsStore: () => ({ settings }) }))

const scopes: ReturnType<typeof effectScope>[] = []

function preferredSize(options: PreferredPageSizeOptions = {}) {
  const scope = effectScope()
  scopes.push(scope)
  return scope.run(() => usePreferredPageSize(options))!
}

async function resize(width: number) {
  vi.stubGlobal('innerWidth', width)
  window.dispatchEvent(new Event('resize'))
  await nextTick()
}

beforeEach(() => {
  settings.value.postsPerPage = 40
  vi.stubGlobal('innerWidth', 1024)
})

afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop()
  vi.unstubAllGlobals()
})

describe('usePreferredPageSize', () => {
  it('updates the mobile cap when the viewport crosses the breakpoint', async () => {
    const size = preferredSize({ min: 10, max: 50, mobileCap: 20 })
    expect(size.value).toBe(40)
    await resize(767)
    expect(size.value).toBe(20)
    await resize(768)
    expect(size.value).toBe(40)
  })

  it('applies the initial mobile cap and a custom breakpoint', async () => {
    vi.stubGlobal('innerWidth', 480)
    const size = preferredSize({ min: 10, max: 50, mobileCap: 12, mobileBreakpoint: 600 })
    expect(size.value).toBe(12)
    await resize(599)
    expect(size.value).toBe(12)
    await resize(600)
    expect(size.value).toBe(40)
  })

  it('continues reacting to preference changes on either side of the breakpoint', async () => {
    const size = preferredSize({ min: 10, max: 50, mobileCap: 20 })
    await resize(500)
    settings.value.postsPerPage = 15
    expect(size.value).toBe(15)
    settings.value.postsPerPage = 60
    expect(size.value).toBe(20)
    await resize(1024)
    expect(size.value).toBe(50)
  })

  it('keeps the configured page size when no mobile cap is requested', async () => {
    const size = preferredSize({ min: 10, max: 50 })
    await resize(500)
    expect(size.value).toBe(40)
    settings.value.postsPerPage = 25
    expect(size.value).toBe(25)
  })

  it('stops observing viewport changes when the owning scope is disposed', async () => {
    const size = preferredSize({ min: 10, max: 50, mobileCap: 20 })
    expect(size.value).toBe(40)
    scopes[0]!.stop()
    await resize(500)
    expect(size.value).toBe(40)
  })
})
