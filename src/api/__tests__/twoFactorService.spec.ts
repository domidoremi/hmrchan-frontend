import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SerializedPublicKeyCredential } from '@/utils/webauthn'
import type { ensureVerificationToken } from '../verificationBridge'

const post = vi.hoisted(() => vi.fn())
const get = vi.hoisted(() => vi.fn())
const verifySecurity = vi.hoisted(() => vi.fn<typeof ensureVerificationToken>())
vi.mock('../client', () => ({ apiClient: { post, get } }))
vi.mock('../verificationBridge', () => ({ ensureVerificationToken: verifySecurity }))
import { twoFactorService } from '../twoFactorService'

const registrationCredential: SerializedPublicKeyCredential = {
  id: 'test-credential',
  rawId: 'dGVzdC1jcmVkZW50aWFs',
  type: 'public-key',
  response: { clientDataJSON: 'e30', attestationObject: 'e30' },
  clientExtensionResults: {},
}

describe('MFA request cancellation', () => {
  beforeEach(() => {
    post.mockReset()
    get.mockReset()
    verifySecurity.mockReset().mockResolvedValue('registration-verification-token')
  })

  it('passes status request configuration and retains calls without options', async () => {
    const controller = new AbortController()
    await twoFactorService.getStatus({ signal: controller.signal, skipErrorToast: true })
    await twoFactorService.getStatus()

    expect(get.mock.calls).toEqual([
      ['/2fa/status', { signal: controller.signal, skipErrorToast: true }],
      ['/2fa/status', undefined],
    ])
    expect(verifySecurity).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
  })

  it('passes cancellation through TOTP setup and does not post after verification is cancelled', async () => {
    const controller = new AbortController()
    await twoFactorService.setup({ signal: controller.signal })

    expect(verifySecurity).toHaveBeenCalledExactlyOnceWith('update_security_settings')
    expect(post).toHaveBeenCalledExactlyOnceWith('/2fa/setup', null, {
      signal: controller.signal,
      securityPolicy: 'sensitive',
      headers: { 'X-Verification-Token': 'registration-verification-token' },
      skipErrorToast: true,
    })

    post.mockReset()
    const verification = Promise.withResolvers<string>()
    verifySecurity.mockReturnValueOnce(verification.promise)
    const pendingController = new AbortController()
    const pendingSetup = twoFactorService.setup({ signal: pendingController.signal })
    pendingController.abort()
    verification.resolve('late-verification-token')

    await expect(pendingSetup).rejects.toBe(pendingController.signal.reason)
    expect(post).not.toHaveBeenCalled()
  })

  it('passes cancellation through TOTP code verification and rejects an already aborted request', async () => {
    const controller = new AbortController()
    await twoFactorService.verify('123456', { signal: controller.signal })

    expect(post).toHaveBeenCalledExactlyOnceWith(
      '/2fa/verify',
      { code: '123456' },
      {
        signal: controller.signal,
        securityPolicy: 'sensitive',
        skipErrorToast: true,
      }
    )

    const abortedController = new AbortController()
    abortedController.abort()
    await expect(
      twoFactorService.verify('123456', { signal: abortedController.signal })
    ).rejects.toBe(abortedController.signal.reason)
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('passes cancellation through code verification while retaining the authenticated request policy', async () => {
    const controller = new AbortController()
    await twoFactorService.verifyLogin('pending', '123456', 'Browser', 'desktop', {
      signal: controller.signal,
    })
    expect(post).toHaveBeenCalledExactlyOnceWith(
      '/2fa/verify-login',
      {
        pending_mfa_login_token: 'pending',
        code: '123456',
        device_name: 'Browser',
        device_type: 'desktop',
      },
      { signal: controller.signal, skipErrorToast: true }
    )
  })

  it('retains anonymous WebAuthn preparation and completion flags with an abortable signal', async () => {
    const controller = new AbortController()
    const credential = { id: 'test-credential' } as never
    await twoFactorService.beginWebAuthnLogin('pending', { signal: controller.signal })
    await twoFactorService.finishWebAuthnLogin(
      'pending',
      'ceremony',
      credential,
      undefined,
      undefined,
      { signal: controller.signal }
    )
    expect(post.mock.calls).toEqual([
      [
        '/2fa/webauthn/authenticate/options',
        { pending_mfa_login_token: 'pending' },
        { signal: controller.signal, skipAuth: true, skipErrorToast: true },
      ],
      [
        '/2fa/webauthn/authenticate/verify',
        { pending_mfa_login_token: 'pending', ceremony_id: 'ceremony', credential },
        { signal: controller.signal, skipAuth: true, skipErrorToast: true },
      ],
    ])
  })

  it('passes cancellation through WebAuthn registration while retaining verification and request policy', async () => {
    const controller = new AbortController()
    await twoFactorService.beginWebAuthnRegistration('Browser', { signal: controller.signal })
    await twoFactorService.finishWebAuthnRegistration(
      'ceremony',
      registrationCredential,
      'Browser',
      { signal: controller.signal }
    )

    expect(verifySecurity).toHaveBeenCalledExactlyOnceWith('update_security_settings')
    expect(post.mock.calls).toEqual([
      [
        '/2fa/webauthn/register/options',
        { device_name: 'Browser' },
        {
          signal: controller.signal,
          securityPolicy: 'sensitive',
          headers: { 'X-Verification-Token': 'registration-verification-token' },
          skipErrorToast: true,
        },
      ],
      [
        '/2fa/webauthn/register/verify',
        { ceremony_id: 'ceremony', credential: registrationCredential, device_name: 'Browser' },
        { signal: controller.signal, securityPolicy: 'sensitive', skipErrorToast: true },
      ],
    ])
  })

  it('supports WebAuthn registration without optional device names or request options', async () => {
    await twoFactorService.beginWebAuthnRegistration()
    await twoFactorService.finishWebAuthnRegistration('ceremony', registrationCredential)

    expect(verifySecurity).toHaveBeenCalledExactlyOnceWith('update_security_settings')
    expect(post.mock.calls).toEqual([
      [
        '/2fa/webauthn/register/options',
        {},
        {
          securityPolicy: 'sensitive',
          headers: { 'X-Verification-Token': 'registration-verification-token' },
          skipErrorToast: true,
        },
      ],
      [
        '/2fa/webauthn/register/verify',
        { ceremony_id: 'ceremony', credential: registrationCredential },
        { securityPolicy: 'sensitive', skipErrorToast: true },
      ],
    ])
  })

  it.each([
    {
      name: 'preparation',
      run: (signal: AbortSignal) =>
        twoFactorService.beginWebAuthnRegistration('Browser', { signal }),
    },
    {
      name: 'completion',
      run: (signal: AbortSignal) =>
        twoFactorService.finishWebAuthnRegistration('ceremony', registrationCredential, 'Browser', {
          signal,
        }),
    },
  ])('does not start registration $name with an aborted signal', async ({ run }) => {
    const controller = new AbortController()
    controller.abort()

    await expect(run(controller.signal)).rejects.toBe(controller.signal.reason)

    expect(verifySecurity).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
  })

  it('does not request registration options after cancellation during verification', async () => {
    const controller = new AbortController()
    const verification = Promise.withResolvers<string>()
    verifySecurity.mockReturnValueOnce(verification.promise)

    const pending = twoFactorService.beginWebAuthnRegistration('Browser', {
      signal: controller.signal,
    })
    expect(verifySecurity).toHaveBeenCalledExactlyOnceWith('update_security_settings')
    expect(post).not.toHaveBeenCalled()

    controller.abort()
    verification.resolve('late-verification-token')

    await expect(pending).rejects.toBe(controller.signal.reason)
    expect(post).not.toHaveBeenCalled()
  })
})
