// @vitest-environment-options {"url":"https://momichan.com"}
import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveAuthRedirectTarget } from '../authRedirect'

const businessTarget = '/profile/favorites?from=login&returnTo=%2Fprofile#saved'
const callbackTargets = [
  '/auth/callback',
  '/auth/callback?source=return#resume',
  '/auth/callback/',
  '/AUTH/Callback#resume',
  'https://momichan.com/auth/callback?source=return#resume',
  '/profile/../auth/callback#resume',
] as const
const fetchGuard = vi.fn(() => {
  throw new Error('Unexpected network request in auth redirect tests')
})

describe('post-authentication return targets', () => {
  beforeEach(() => {
    fetchGuard.mockClear()
    vi.stubGlobal('fetch', fetchGuard)
  })

  afterEach(() => {
    try {
      assert.equal(fetchGuard.mock.calls.length, 0)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each([
    businessTarget,
    '/profile/security?returnTo=%2Fprofile#passkeys',
    '/login?reauth=sensitive&redirect=%2Fprofile%2Fsecurity#verify',
    '/login?flow=restore#resume',
    '/auth/passkeys/recovery?intent=login',
    '/auth/callback-history?source=return#resume',
    '/profile/security?returnTo=/auth/callback#passkeys',
  ])('preserves the complete non-callback target %s', (target) => {
    expect(resolveAuthRedirectTarget(target)).toBe(target)
  })

  it('normalizes a same-origin absolute business target without losing query or hash', () => {
    expect(resolveAuthRedirectTarget(`https://momichan.com${businessTarget}`)).toBe(businessTarget)
  })

  it.each(callbackTargets)(
    'uses the business fallback instead of completion target %s',
    (target) => {
      expect(resolveAuthRedirectTarget(target, businessTarget)).toBe(businessTarget)
    }
  )

  it.each(callbackTargets)('does not restore completion target %s from the fallback', (target) => {
    expect(resolveAuthRedirectTarget(null, target)).toBe('/')
    expect(resolveAuthRedirectTarget('/auth/callback#resume', target)).toBe('/')
    expect(resolveAuthRedirectTarget(businessTarget, target)).toBe(businessTarget)
  })

  it.each([null, undefined, '', '//example.invalid/profile', 'javascript:alert(1)'])(
    'retains the business fallback for invalid candidate %s',
    (target) => {
      expect(resolveAuthRedirectTarget(target, businessTarget)).toBe(businessTarget)
    }
  )

  it('retains the same-origin requirement for an absolute candidate', () => {
    expect(
      resolveAuthRedirectTarget('https://himeri.momichan.com/profile/security', businessTarget)
    ).toBe(businessTarget)
  })

  it.each([
    'https://momichan.com/profile/security',
    'https://himeri.momichan.com/auth/callback?source=return#resume',
  ])('does not rewrite the existing allowlisted absolute fallback %s', (fallback) => {
    expect(resolveAuthRedirectTarget(null, fallback)).toBe(fallback)
  })
})
