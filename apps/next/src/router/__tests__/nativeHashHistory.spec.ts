import { expect, it, vi } from 'vitest'
import { createWebHistory } from 'vue-router'

it('reports back and forward deltas after a native hash link creates an entry without state', async () => {
  const originalUrl = window.location.href
  const originalState: unknown = window.history.state
  const routerHistory = createWebHistory()
  const onNavigation = vi.fn()
  const removeListener = routerHistory.listen(onNavigation)
  const pendingEvents = new AbortController()
  const link = document.createElement('a')
  link.href = '#native-history-target'
  document.body.append(link)

  function waitForPopState(navigate: () => void) {
    return new Promise<PopStateEvent>((resolve) => {
      window.addEventListener('popstate', resolve, { once: true, signal: pendingEvents.signal })
      navigate()
    })
  }

  try {
    routerHistory.replace('/native-hash-history')
    const nativeEntry = await waitForPopState(() => link.click())
    expect(nativeEntry.state ?? null).toBeNull()

    await waitForPopState(() => routerHistory.go(-1))
    expect(routerHistory.location).toBe('/native-hash-history')
    await waitForPopState(() => routerHistory.go(1))
    expect(routerHistory.location).toBe('/native-hash-history#native-history-target')

    expect(onNavigation).toHaveBeenCalledTimes(3)
    expect(onNavigation.mock.calls.slice(1)).toEqual([
      [
        '/native-hash-history',
        '/native-hash-history#native-history-target',
        expect.objectContaining({ delta: -1, direction: 'back' }),
      ],
      [
        '/native-hash-history#native-history-target',
        '/native-hash-history',
        expect.objectContaining({ delta: 1, direction: 'forward' }),
      ],
    ])
  } finally {
    removeListener()
    routerHistory.destroy()
    pendingEvents.abort()
    link.remove()
    window.history.replaceState(originalState, '', originalUrl)
  }
})
