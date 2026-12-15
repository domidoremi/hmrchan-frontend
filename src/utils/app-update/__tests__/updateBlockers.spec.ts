import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import {
  getActiveUpdateBlockerIds,
  hasActiveUpdateBlockers,
  resetUpdateBlockersForTest,
  setUpdateBlockerActive,
  subscribeToUpdateBlockers,
  useUpdateBlocker,
} from '../updateBlockers'

afterEach(resetUpdateBlockersForTest)

describe('update blockers', () => {
  it('keeps a shared ID until the last active draft is cleared', async () => {
    const changes = vi.fn()
    subscribeToUpdateBlockers(changes)
    const first = effectScope()
    const second = effectScope()
    const active = ref(true)
    first.run(() => useUpdateBlocker(' thread ', true))
    second.run(() => useUpdateBlocker('thread', active))
    first.stop()
    expect(getActiveUpdateBlockerIds()).toEqual(['thread'])
    expect(changes).toHaveBeenCalledTimes(1)

    active.value = false
    await nextTick()
    second.stop()
    expect(hasActiveUpdateBlockers()).toBe(false)
    expect(changes).toHaveBeenCalledTimes(2)
  })

  it('moves a draft without briefly allowing a reload or clearing a manual blocker', async () => {
    const scope = effectScope()
    const id = ref('first')
    const snapshots: string[][] = []
    subscribeToUpdateBlockers(() => snapshots.push(getActiveUpdateBlockerIds()))
    scope.run(() => useUpdateBlocker(id, true))
    id.value = 'second'
    await nextTick()
    expect(snapshots).toEqual([['first'], ['second']])

    setUpdateBlockerActive('second', true)
    setUpdateBlockerActive('second', true)
    scope.stop()
    expect(getActiveUpdateBlockerIds()).toEqual(['second'])
    setUpdateBlockerActive('second', false)
    expect(hasActiveUpdateBlockers()).toBe(false)
  })
})
