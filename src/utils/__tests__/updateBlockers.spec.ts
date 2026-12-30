import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, type EffectScope } from 'vue'
import {
  getActiveUpdateBlockerIds,
  hasActiveUpdateBlockers,
  resetUpdateBlockersForTest,
  setUpdateBlockerActive,
  subscribeToUpdateBlockers,
  useUpdateBlocker,
} from '../app-update/updateBlockers'

const scopes: EffectScope[] = []

function createBlocker(id: string, active = true) {
  const scope = effectScope()
  const blockerId = ref(id)
  const isActive = ref(active)
  scopes.push(scope)
  scope.run(() => useUpdateBlocker(blockerId, isActive))
  return { scope, id: blockerId, active: isActive }
}

afterEach(() => {
  scopes.splice(0).forEach((scope) => scope.stop())
  resetUpdateBlockersForTest()
})

describe('update blockers', () => {
  it('does not let an empty reply form release another form with a draft', () => {
    createBlocker('comment-form:post:root')
    const emptyReply = createBlocker('comment-form:post:root', false)

    expect(getActiveUpdateBlockerIds()).toEqual(['comment-form:post:root'])
    emptyReply.scope.stop()
    expect(hasActiveUpdateBlockers()).toBe(true)
  })

  it.each(['clear', 'dispose'] as const)(
    'keeps a shared reply blocker when another form is released by %s',
    async (release) => {
      const firstReply = createBlocker('discussion-comment-form:discussion:root')
      const secondReply = createBlocker('discussion-comment-form:discussion:root')
      const listener = vi.fn()
      subscribeToUpdateBlockers(listener)

      if (release === 'clear') {
        secondReply.active.value = false
        await nextTick()
      } else {
        secondReply.scope.stop()
      }

      expect(getActiveUpdateBlockerIds()).toEqual(['discussion-comment-form:discussion:root'])
      expect(listener).not.toHaveBeenCalled()
      firstReply.scope.stop()
      expect(hasActiveUpdateBlockers()).toBe(false)
      expect(listener).toHaveBeenCalledTimes(1)
    }
  )

  it('moves only its own blocker when the resource ID changes', async () => {
    const firstReply = createBlocker('comment-form:post:root')
    const secondReply = createBlocker('comment-form:post:root')

    secondReply.id.value = 'comment-form:other:root'
    await nextTick()

    expect(getActiveUpdateBlockerIds()).toEqual([
      'comment-form:other:root',
      'comment-form:post:root',
    ])
    firstReply.scope.stop()
    expect(getActiveUpdateBlockerIds()).toEqual(['comment-form:other:root'])
    secondReply.scope.stop()
    expect(hasActiveUpdateBlockers()).toBe(false)
  })

  it('keeps imperative blockers idempotent and independent of scoped owners', async () => {
    const listener = vi.fn()
    const unsubscribe = subscribeToUpdateBlockers(listener)
    setUpdateBlockerActive(' shared ', true)
    setUpdateBlockerActive('shared', true)
    const scoped = createBlocker('shared', false)
    expect(getActiveUpdateBlockerIds()).toEqual(['shared'])

    scoped.active.value = true
    await nextTick()
    setUpdateBlockerActive('shared', false)
    expect(hasActiveUpdateBlockers()).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)

    scoped.scope.stop()
    expect(hasActiveUpdateBlockers()).toBe(false)
    expect(listener).toHaveBeenCalledTimes(2)
    unsubscribe()
    setUpdateBlockerActive('shared', true)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('ignores empty IDs and releases its owner when its ID becomes empty', async () => {
    const blocker = createBlocker(' ')
    setUpdateBlockerActive('', true)
    expect(hasActiveUpdateBlockers()).toBe(false)

    blocker.id.value = ' draft '
    await nextTick()
    expect(getActiveUpdateBlockerIds()).toEqual(['draft'])
    blocker.id.value = ''
    await nextTick()
    expect(hasActiveUpdateBlockers()).toBe(false)
  })
})
