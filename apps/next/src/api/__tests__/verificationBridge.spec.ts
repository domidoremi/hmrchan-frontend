import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { captureAuthSessionSnapshot, transitionAuthSessionScope } from '@/services/authSessionScope'

vi.mock('@/i18n', () => ({
  default: {
    global: {
      t: (key: string) => key,
    },
  },
}))

vi.mock('@/utils/clientReporter', () => ({
  reportClientError: vi.fn(),
  reportClientEvent: vi.fn(),
}))

vi.mock('../authService', () => {
  const verifyIdentity = vi.fn()

  return {
    authService: {
      verifyIdentity,
    },
    ApiError: class ApiError extends Error {
      status: number
      code: string | undefined
      details: Record<string, unknown> | undefined

      constructor(
        message: string,
        status: number,
        code?: string,
        details?: Record<string, unknown>
      ) {
        super(message)
        this.status = status
        this.code = code
        this.details = details
      }
    },
  }
})

import { ApiError, authService } from '../authService'
import { reportClientError, reportClientEvent } from '@/utils/clientReporter'
import {
  clearVerificationToken,
  dismissVerification,
  ensureVerificationToken,
  getCachedVerificationToken,
  isUnauthenticatedVerificationError,
  requestVerification,
  resolveVerification,
  verificationDialogState,
} from '../verificationBridge'

describe('verificationBridge', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clearVerificationToken()
  })

  afterEach(() => {
    dismissVerification()
    vi.restoreAllMocks()
  })

  it.each(['secret-password', ' secret-password', 'secret-password ', ' secret-password '])(
    'caches verification tokens without changing password %j',
    async (password) => {
      const signal = new AbortController().signal
      vi.mocked(authService.verifyIdentity).mockResolvedValueOnce({
        verification_token: 'step-up-token',
        expires_in: 300,
        step_up_required: true,
      })

      const firstToken = await ensureVerificationToken('update_security_settings', {
        password,
        signal,
      })
      const secondToken = await ensureVerificationToken('update_security_settings')

      expect(firstToken).toBe('step-up-token')
      expect(secondToken).toBe('step-up-token')
      expect(getCachedVerificationToken('update_security_settings')).toBe('step-up-token')
      expect(authService.verifyIdentity).toHaveBeenCalledExactlyOnceWith(
        password,
        'update_security_settings',
        undefined,
        { skipErrorToast: true, signal }
      )
    }
  )

  it('maps rejected password verification to its existing failure error', async () => {
    vi.mocked(authService.verifyIdentity).mockRejectedValueOnce(
      new ApiError('Invalid password', 401)
    )

    await expect(
      ensureVerificationToken('export_data', { password: 'secret-password' })
    ).rejects.toMatchObject({ status: 401, code: 'VERIFICATION_FAILED' })
    expect(getCachedVerificationToken('export_data')).toBeNull()
    expect(reportClientError).toHaveBeenCalledExactlyOnceWith(
      'verification.password_rejected',
      expect.any(ApiError),
      { action: 'export_data', hasResourceId: false },
      { severity: 'warn' }
    )
  })

  it('preserves an unauthenticated error from password verification', async () => {
    const error = new ApiError('expired session', 401, 'UNAUTHENTICATED')
    vi.mocked(authService.verifyIdentity).mockRejectedValueOnce(error)

    await expect(
      ensureVerificationToken('export_data', { password: 'secret-password' })
    ).rejects.toBe(error)
    expect(getCachedVerificationToken('export_data')).toBeNull()
    expect(reportClientError).not.toHaveBeenCalled()
  })

  it.each([
    { action: 'delete_account' },
    { action: 'export_data' },
    { action: 'export_data', resourceId: 'other' },
  ])(
    'keeps one confirmation bound to its initiating operation when $action overlaps',
    async (other) => {
      const original = ensureVerificationToken('export_data')
      const overlapping = ensureVerificationToken(other.action, other)
      expect(verificationDialogState.currentRequest.value?.action).toBe('export_data')
      resolveVerification({ verificationToken: 'confirmed', action: 'export_data' })
      await expect(overlapping).rejects.toMatchObject({
        code: 'VERIFICATION_IN_PROGRESS',
        status: 409,
      })
      await expect(original).resolves.toBe('confirmed')
    }
  )

  it('closes a cancelled request without affecting the next dialog', async () => {
    const controller = new AbortController()
    const original = ensureVerificationToken('export_data', { signal: controller.signal })
    controller.abort()
    const wasClosed = !verificationDialogState.isOpen.value
    const next = requestVerification({ action: 'delete_account' })
    resolveVerification({ action: 'delete_account', verificationToken: 'next' })
    await expect(original).rejects.toBe(controller.signal.reason)
    expect(wasClosed).toBe(true)
    await expect(next).resolves.toMatchObject({ verificationToken: 'next' })
    expect(getCachedVerificationToken('export_data')).toBeNull()
  })

  it('does not prompt or use a cached result after the caller leaves', async () => {
    const controller = new AbortController()
    const completed = requestVerification({ action: 'export_data' })
    resolveVerification({ action: 'export_data', verificationToken: 'ready' })
    await completed
    controller.abort()
    await expect(
      ensureVerificationToken('export_data', { signal: controller.signal })
    ).rejects.toBe(controller.signal.reason)
    expect(verificationDialogState.isOpen.value).toBe(false)
  })

  it('does not accept unrelated, late or unsolicited dialog completions', async () => {
    const first = requestVerification({ action: 'delete_content', resourceId: 'a' })
    resolveVerification({ action: 'export_data', verificationToken: 'different' })
    resolveVerification({ action: 'delete_content', resourceId: 'b', verificationToken: 'other' })
    expect(verificationDialogState.isOpen.value).toBe(true)
    dismissVerification()
    resolveVerification({ action: 'delete_content', resourceId: 'a', verificationToken: 'late' })
    await expect(first).resolves.toBeNull()
    expect(getCachedVerificationToken('export_data')).toBeNull()
    expect(getCachedVerificationToken('delete_content', 'a')).toBeNull()
    expect(getCachedVerificationToken('delete_content', 'b')).toBeNull()
  })

  it('invalidates cached and pending confirmations on a new login with the same id', async () => {
    transitionAuthSessionScope('member')
    const first = requestVerification({ action: 'export_data' })
    resolveVerification({ action: 'export_data', verificationToken: 'previous' })
    await first
    const pending = requestVerification({ action: 'delete_account' })
    transitionAuthSessionScope('member')
    expect(verificationDialogState.isOpen.value).toBe(false)
    expect(getCachedVerificationToken('export_data')).toBeNull()
    await expect(pending).resolves.toBeNull()
  })

  it('discards an earlier direct confirmation if the account changes while waiting', async () => {
    const response = Promise.withResolvers<{ verification_token: string }>()
    vi.mocked(authService.verifyIdentity).mockReturnValueOnce(response.promise)
    const pending = ensureVerificationToken('update_security_settings', { password: 'sample' })
    transitionAuthSessionScope('new-member')
    response.resolve({ verification_token: 'previous' })
    await expect(pending).rejects.toMatchObject({ code: 'VERIFICATION_CANCELLED' })
    expect(getCachedVerificationToken('update_security_settings')).toBeNull()
  })

  it.each([{ action: 'delete_account' }, { resource_id: 'other' }])(
    'does not cache a confirmation for a different target: %o',
    async (wrongTarget) => {
      vi.mocked(authService.verifyIdentity).mockResolvedValueOnce({
        verification_token: 'unrelated',
        ...wrongTarget,
      })
      await expect(
        ensureVerificationToken('delete_content', { resourceId: 'requested', password: 'sample' })
      ).rejects.toMatchObject({ code: 'VERIFICATION_FAILED' })
      expect(getCachedVerificationToken('delete_content', 'requested')).toBeNull()
    }
  )

  it('requires a fresh confirmation after the service rejected the prior one', async () => {
    const first = requestVerification({ action: 'export_data' })
    resolveVerification({ action: 'export_data', verificationToken: 'first' })
    await first
    const renewed = ensureVerificationToken('export_data', { forceRefresh: true })
    dismissVerification()
    await expect(renewed).rejects.toMatchObject({ code: 'VERIFICATION_CANCELLED' })
    expect(getCachedVerificationToken('export_data')).toBeNull()
  })

  it('stores interactive verification results in cache', async () => {
    const pending = requestVerification({ action: 'revoke_sessions' })

    resolveVerification({
      verificationToken: 'session-token',
      action: 'revoke_sessions',
      expiresIn: 300,
    })

    await expect(pending).resolves.toMatchObject({
      verificationToken: 'session-token',
      action: 'revoke_sessions',
    })
    expect(getCachedVerificationToken('revoke_sessions')).toBe('session-token')
  })

  it('accepts a null signal from request configuration', async () => {
    vi.mocked(authService.verifyIdentity).mockResolvedValueOnce({
      verification_token: 'password-token',
    })
    await expect(
      ensureVerificationToken('delete_account', {
        password: 'secret-password',
        signal: null,
      })
    ).resolves.toBe('password-token')

    const pending = ensureVerificationToken('export_data', { signal: null })
    resolveVerification({ verificationToken: 'export-token', action: 'export_data' })

    await expect(pending).resolves.toBe('export-token')
  })

  it('resolves interactive verification as null when the dialog is dismissed', async () => {
    const pending = requestVerification({ action: 'export_data' })

    dismissVerification()

    await expect(pending).resolves.toBeNull()
  })

  it('preserves the verification cancellation error for a dismissed token request', async () => {
    const pending = ensureVerificationToken('export_data')

    dismissVerification()

    await expect(pending).rejects.toMatchObject({ code: 'VERIFICATION_CANCELLED' })
  })

  it('does not open the dialog for an already cancelled caller', async () => {
    const controller = new AbortController()
    controller.abort()

    const pending = requestVerification({ action: 'export_data' }, controller.signal)
    const outcome = pending.catch((error: unknown) => error)

    expect(verificationDialogState.isOpen.value).toBe(false)
    await expect(outcome).resolves.toBe(controller.signal.reason)
    expect(reportClientEvent).not.toHaveBeenCalled()
  })

  it('closes the dialog when its only caller cancels', async () => {
    const controller = new AbortController()
    const removeListener = vi.spyOn(controller.signal, 'removeEventListener')
    const pending = requestVerification({ action: 'export_data' }, controller.signal)
    const outcome = pending.catch((error: unknown) => error)

    expect(verificationDialogState.isOpen.value).toBe(true)
    controller.abort(new Error('page closed'))

    expect(verificationDialogState.isOpen.value).toBe(false)
    expect(verificationDialogState.currentRequest.value).toBeNull()
    await expect(outcome).resolves.toBe(controller.signal.reason)
    expect(removeListener).toHaveBeenCalledWith('abort', expect.any(Function))

    const next = requestVerification({ action: 'delete_account' })
    expect(verificationDialogState.currentRequest.value?.action).toBe('delete_account')
    dismissVerification()
    await expect(next).resolves.toBeNull()
  })

  it('does not let a cancelled overlapping caller dismiss the original confirmation', async () => {
    const original = requestVerification({ action: 'export_data' })
    const controller = new AbortController()
    const overlapping = requestVerification({ action: 'export_data' }, controller.signal)
    await expect(overlapping).rejects.toMatchObject({
      code: 'VERIFICATION_IN_PROGRESS',
      status: 409,
    })
    controller.abort()
    expect(verificationDialogState.isOpen.value).toBe(true)
    const result = { verificationToken: 'export-token', action: 'export_data' }
    resolveVerification(result)
    await expect(original).resolves.toEqual(result)
    expect(getCachedVerificationToken('export_data')).toBe('export-token')
  })

  it('does not give an overlapping caller ownership after the original caller cancels', async () => {
    const firstController = new AbortController()
    const secondController = new AbortController()
    const first = requestVerification({ action: 'export_data' }, firstController.signal).catch(
      (error: unknown) => error
    )
    const second = requestVerification({ action: 'export_data' }, secondController.signal)
    await expect(second).rejects.toMatchObject({ code: 'VERIFICATION_IN_PROGRESS', status: 409 })
    firstController.abort()
    expect(verificationDialogState.isOpen.value).toBe(false)
    secondController.abort()
    expect(verificationDialogState.isOpen.value).toBe(false)
    await expect(first).resolves.toBe(firstController.signal.reason)
  })

  it.each(['resolve', 'dismiss'] as const)(
    'removes the owner abort listener after %s without registering an overlapping caller',
    async (settlement) => {
      const controller = new AbortController()
      const overlapController = new AbortController()
      const removeListener = vi.spyOn(controller.signal, 'removeEventListener')
      const overlapListener = vi.spyOn(overlapController.signal, 'addEventListener')
      const pending = requestVerification({ action: 'export_data' }, controller.signal)
      const overlapping = requestVerification({ action: 'export_data' }, overlapController.signal)
      await expect(overlapping).rejects.toMatchObject({ code: 'VERIFICATION_IN_PROGRESS' })
      const result = { verificationToken: 'export-token', action: 'export_data' }
      if (settlement === 'resolve') resolveVerification(result)
      else dismissVerification()
      await expect(pending).resolves.toEqual(settlement === 'resolve' ? result : null)
      expect(removeListener).toHaveBeenCalledWith('abort', expect.any(Function))
      expect(overlapListener).not.toHaveBeenCalled()
    }
  )

  it('ignores a verification result after all callers cancel', async () => {
    const controller = new AbortController()
    const pending = requestVerification({ action: 'export_data' }, controller.signal).catch(
      (error: unknown) => error
    )
    controller.abort()
    resolveVerification({ verificationToken: 'late-token', action: 'export_data' })

    expect(getCachedVerificationToken('export_data')).toBeNull()
    expect(reportClientEvent).not.toHaveBeenCalledWith('verification.resolved', expect.anything())
    await expect(pending).resolves.toBe(controller.signal.reason)
  })

  it('rejects an already cancelled caller before reading a cached token', async () => {
    const pending = requestVerification({ action: 'export_data' })
    resolveVerification({ verificationToken: 'cached-token', action: 'export_data' })
    await pending
    const controller = new AbortController()
    controller.abort()

    await expect(
      ensureVerificationToken('export_data', { signal: controller.signal })
    ).rejects.toBe(controller.signal.reason)
    expect(verificationDialogState.isOpen.value).toBe(false)
  })

  it('forwards interactive cancellation without storing the signal in dialog state', async () => {
    const controller = new AbortController()
    const pending = ensureVerificationToken('export_data', { signal: controller.signal })
    const outcome = pending.catch((error: unknown) => error)

    expect(verificationDialogState.currentRequest.value).not.toHaveProperty('signal')
    controller.abort()
    expect(verificationDialogState.isOpen.value).toBe(false)
    await expect(outcome).resolves.toBe(controller.signal.reason)
  })

  it('skips password verification for an already cancelled caller', async () => {
    const controller = new AbortController()
    controller.abort()

    await expect(
      ensureVerificationToken('export_data', {
        password: 'secret-password',
        signal: controller.signal,
      })
    ).rejects.toBe(controller.signal.reason)
    expect(authService.verifyIdentity).not.toHaveBeenCalled()
  })

  it.each(['resolve', 'reject'] as const)(
    'discards a password verification %s after cancellation',
    async (settlement) => {
      const controller = new AbortController()
      const verification = Promise.withResolvers<{ verification_token: string }>()
      vi.mocked(authService.verifyIdentity).mockReturnValueOnce(verification.promise)
      const pending = ensureVerificationToken('export_data', {
        password: 'secret-password',
        resourceId: 'account',
        signal: controller.signal,
      })
      const outcome = pending.catch((error: unknown) => error)
      controller.abort()

      if (settlement === 'resolve') {
        verification.resolve({ verification_token: 'late-token' })
      } else {
        verification.reject(new ApiError('Invalid password', 401))
      }

      await expect(outcome).resolves.toBe(controller.signal.reason)
      expect(authService.verifyIdentity).toHaveBeenCalledWith(
        'secret-password',
        'export_data',
        'account',
        { skipErrorToast: true, signal: controller.signal }
      )
      expect(getCachedVerificationToken('export_data', 'account')).toBeNull()
      expect(reportClientEvent).not.toHaveBeenCalled()
      expect(reportClientError).not.toHaveBeenCalled()
    }
  )

  it.each([
    new ApiError('expired session', 401, 'UNAUTHENTICATED'),
    new ApiError('expired session', 401, 'NOT_AUTHENTICATED'),
    new ApiError('Not authenticated', 401),
    new ApiError('Please login again', 401),
    new ApiError('请先登录', 401),
    new ApiError('請先登入', 401),
    new ApiError('認証が必要です', 401),
    new ApiError('localized message', 401, undefined, { rawMessage: 'Please login again' }),
  ])('recognizes unauthenticated verification errors', (error) => {
    expect(isUnauthenticatedVerificationError(error)).toBe(true)
  })

  it('keeps invalid-password verification errors distinct from an expired session', () => {
    const error = new ApiError('Invalid password', 401, 'VERIFICATION_FAILED')

    expect(isUnauthenticatedVerificationError(error)).toBe(false)
  })

  it('clears cached tokens and dismisses an interactive request when the session changes', async () => {
    const pending = requestVerification({ action: 'revoke_sessions' })
    resolveVerification({
      verificationToken: 'session-token',
      action: 'revoke_sessions',
      expiresIn: 300,
    })
    await pending
    const replacement = requestVerification({ action: 'revoke_sessions' })
    transitionAuthSessionScope('replacement-user')
    await expect(replacement).resolves.toBeNull()
    expect(getCachedVerificationToken('revoke_sessions')).toBeNull()
  })

  it('does not cache password verification completed after a session change', async () => {
    const verification = Promise.withResolvers<{ verification_token: string; expires_in: number }>()
    vi.mocked(authService.verifyIdentity).mockReturnValueOnce(verification.promise)
    const pending = ensureVerificationToken('update_security_settings', {
      password: 'secret-password',
    })
    transitionAuthSessionScope('new-password-session')
    verification.resolve({ verification_token: 'late-token', expires_in: 300 })
    await expect(pending).rejects.toMatchObject({ code: 'VERIFICATION_CANCELLED' })
    expect(getCachedVerificationToken('update_security_settings')).toBeNull()
  })

  it('leaves a replacement request pending when a previous session resolves the same action', async () => {
    const previous = captureAuthSessionSnapshot()
    transitionAuthSessionScope('replacement-dialog-session')
    const pending = requestVerification({ action: 'export_data' })
    resolveVerification({ verificationToken: 'late-token', action: 'export_data' }, previous)
    expect(verificationDialogState.isOpen.value).toBe(true)
    expect(getCachedVerificationToken('export_data')).toBeNull()
    resolveVerification(
      { verificationToken: 'current-token', action: 'export_data' },
      captureAuthSessionSnapshot()
    )
    await expect(pending).resolves.toMatchObject({ verificationToken: 'current-token' })
  })
})
