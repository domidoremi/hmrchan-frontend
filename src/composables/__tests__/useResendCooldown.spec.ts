import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, type EffectScope } from 'vue'
import { useResendCooldown } from '../useResendCooldown'

let scope: EffectScope

beforeEach(() => {
  vi.useFakeTimers()
  scope = effectScope()
})

afterEach(() => {
  scope.stop()
  vi.useRealTimers()
})

describe('useResendCooldown', () => {
  it.each([10_000, 55_000])(
    'expires after sixty elapsed seconds when the clock rolls back at %i milliseconds',
    (elapsed) => {
      scope.run(() => {
        const { resendCooldown, startCooldown } = useResendCooldown()
        startCooldown()
        vi.advanceTimersByTime(elapsed)
        expect(resendCooldown.value).toBe(60 - elapsed / 1000)

        vi.setSystemTime(Date.now() - 3_600_000)
        document.dispatchEvent(new Event('visibilitychange'))
        expect(resendCooldown.value).toBe(60 - elapsed / 1000)

        vi.advanceTimersByTime(59_000 - elapsed)
        expect(resendCooldown.value).toBe(1)
        vi.advanceTimersByTime(1000)
        expect(resendCooldown.value).toBe(0)
        expect(vi.getTimerCount()).toBe(0)
      })
    }
  )
})
