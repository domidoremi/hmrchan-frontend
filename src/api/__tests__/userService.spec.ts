import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../client', () => ({
  apiClient: {
    get: vi.fn(),
    patch: vi.fn(),
    post: vi.fn(),
  },
}))

vi.mock('../verificationBridge', () => ({
  ensureVerificationToken: vi.fn(),
}))

import { apiClient } from '../client'
import { ensureVerificationToken } from '../verificationBridge'
import { normalizeAvatarUrl, userService } from '../userService'

describe('normalizeAvatarUrl', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('drops retired legacy relative avatar paths', () => {
    expect(normalizeAvatarUrl('/uploads/avatars/test.jpg')).toBeNull()
  })

  it('drops retired legacy absolute avatar paths on the site origin', () => {
    expect(normalizeAvatarUrl('https://momichan.com/uploads/avatars/test.jpg')).toBeNull()
  })

  it('falls back YouTube maxres avatars to hqdefault before request', () => {
    expect(normalizeAvatarUrl('https://i.ytimg.com/vi/demo/maxresdefault.jpg')).toBe(
      'https://i.ytimg.com/vi/demo/hqdefault.jpg'
    )
  })

  it('drops tiktok avatar urls that cannot be proxied safely', () => {
    expect(normalizeAvatarUrl('https://p16-sign-sg.tiktokcdn.com/avatar.jpeg')).toBeNull()
  })

  it('drops twitter avatar urls that cannot be proxied safely', () => {
    expect(normalizeAvatarUrl('https://pbs.twimg.com/profile_images/demo/avatar.jpg')).toBeNull()
  })

  it('leaves other absolute avatar urls untouched', () => {
    expect(normalizeAvatarUrl('https://cdn.example.com/avatar.jpg')).toBe(
      'https://cdn.example.com/avatar.jpg'
    )
  })

  it('sends delete-account verification tokens in the verification header', async () => {
    vi.mocked(ensureVerificationToken).mockResolvedValueOnce('delete-token')

    await userService.deleteAccount('cleanup')

    expect(ensureVerificationToken).toHaveBeenCalledWith('delete_account', { signal: undefined })
    expect(apiClient.post).toHaveBeenCalledWith(
      '/account/delete',
      {
        confirm: true,
        reason: 'cleanup',
      },
      {
        headers: {
          'X-Verification-Token': 'delete-token',
        },
        verificationAction: 'delete_account',
      }
    )
  })

  it('does not submit an account deletion if the page closes during verification', async () => {
    const verification = Promise.withResolvers<string>()
    vi.mocked(ensureVerificationToken).mockReturnValueOnce(verification.promise)
    const controller = new AbortController()
    const pending = userService.deleteAccount(undefined, { signal: controller.signal })
    controller.abort()
    verification.resolve('delete-token')

    await expect(pending).rejects.toBe(controller.signal.reason)
    expect(apiClient.post).not.toHaveBeenCalled()
  })

  it('forwards cancellation and caller-owned feedback without adding an empty reason', async () => {
    vi.mocked(ensureVerificationToken).mockResolvedValueOnce('delete-token')
    const options = { signal: new AbortController().signal, skipErrorToast: true }
    await userService.deleteAccount(undefined, options)
    expect(ensureVerificationToken).toHaveBeenCalledExactlyOnceWith('delete_account', {
      signal: options.signal,
    })
    expect(apiClient.post).toHaveBeenCalledExactlyOnceWith(
      '/account/delete',
      { confirm: true },
      expect.objectContaining(options)
    )
  })

  it('preserves default account-restoration request policies', async () => {
    const data = { identifier: 'fixture', password: 'fixture-password' }

    await userService.restoreAccount(data)

    expect(apiClient.post).toHaveBeenCalledExactlyOnceWith('/account/restore', data, {})
  })

  it('forwards account-restoration cancellation and caller-owned feedback', async () => {
    const data = { identifier: 'fixture', password: 'fixture-password' }
    const options = { signal: new AbortController().signal, skipErrorToast: true }

    await userService.restoreAccount(data, options)

    expect(apiClient.post).toHaveBeenCalledExactlyOnceWith('/account/restore', data, options)
  })

  it('forwards cancellation options for account status and data summary reads', async () => {
    const options = { signal: new AbortController().signal, skipErrorToast: true }

    await userService.getDeletionStatus(options)
    await userService.getDataSummary(options)

    expect(apiClient.get).toHaveBeenNthCalledWith(1, '/account/deletion-status', options)
    expect(apiClient.get).toHaveBeenNthCalledWith(2, '/account/data-summary', options)
  })

  it('keeps the avatar file and forwards cancellation and caller-owned feedback', async () => {
    const file = new File(['avatar'], 'avatar.png', { type: 'image/png' })
    const options = { signal: new AbortController().signal, skipErrorToast: true }
    vi.mocked(apiClient.post).mockResolvedValueOnce({ url: '/avatar.png' })

    await expect(userService.uploadAvatar(file, options)).resolves.toEqual({ url: '/avatar.png' })

    expect(apiClient.post).toHaveBeenCalledExactlyOnceWith(
      '/upload/avatar',
      expect.any(FormData),
      options
    )
    const data = vi.mocked(apiClient.post).mock.lastCall?.[1]
    expect(data instanceof FormData && data.get('file')).toBe(file)
  })

  it('forwards profile clears and the caller cancellation signal to PATCH', async () => {
    const options = { signal: new AbortController().signal, skipErrorToast: true }
    await userService.updateProfile({ bio: '' }, options)
    expect(apiClient.patch).toHaveBeenCalledExactlyOnceWith(
      '/users/me/profile',
      { bio: '' },
      options
    )
  })

  it('requests the account export as a file with a verification header', async () => {
    vi.mocked(ensureVerificationToken).mockResolvedValueOnce('export-token')
    vi.mocked(apiClient.post).mockRejectedValueOnce(new Error('export unavailable'))

    await expect(userService.exportData()).rejects.toThrow('export unavailable')

    expect(ensureVerificationToken).toHaveBeenCalledWith('export_data', { signal: undefined })
    expect(apiClient.post).toHaveBeenCalledWith('/account/export-data', null, {
      headers: {
        'X-Verification-Token': 'export-token',
      },
      verificationAction: 'export_data',
      responseType: 'blob',
    })
  })
})

describe('account data download', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn().mockReturnValue('blob:account-export'),
      revokeObjectURL: vi.fn(),
    })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    vi.mocked(ensureVerificationToken).mockResolvedValue('export-token')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('skips verification for an already cancelled export', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(userService.exportData({ signal: controller.signal })).rejects.toBe(
      controller.signal.reason
    )
    expect(ensureVerificationToken).not.toHaveBeenCalled()
    expect(apiClient.post).not.toHaveBeenCalled()
  })

  it('does not start an export if the page closes during verification', async () => {
    const controller = new AbortController()
    const verification = Promise.withResolvers<string>()
    vi.mocked(ensureVerificationToken).mockReturnValueOnce(verification.promise)
    const pending = userService.exportData({ signal: controller.signal })
    controller.abort()
    verification.resolve('export-token')

    await expect(pending).rejects.toBe(controller.signal.reason)
    expect(apiClient.post).not.toHaveBeenCalled()
  })

  it('discards a file returned after cancellation even if the request completes', async () => {
    const controller = new AbortController()
    const options = { signal: controller.signal, skipErrorToast: true }
    const file = Promise.withResolvers<Blob>()
    vi.mocked(apiClient.post).mockReturnValueOnce(file.promise)
    const pending = userService.exportData(options)
    await vi.waitFor(() => expect(apiClient.post).toHaveBeenCalledOnce())
    controller.abort()
    file.resolve(new Blob(['{}']))

    await expect(pending).rejects.toBe(controller.signal.reason)
    expect(ensureVerificationToken).toHaveBeenCalledExactlyOnceWith('export_data', {
      signal: options.signal,
    })
    expect(apiClient.post).toHaveBeenCalledWith(
      '/account/export-data',
      null,
      expect.objectContaining(options)
    )
    expect(URL.createObjectURL).not.toHaveBeenCalled()
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled()
  })

  it('downloads the returned file and releases its URL', async () => {
    const exportedFile = new Blob(['{"truncated":false,"favorites":[]}'], {
      type: 'application/json',
    })
    vi.mocked(apiClient.post).mockResolvedValueOnce(exportedFile)
    const clickedFiles: HTMLAnchorElement[] = []
    vi.mocked(HTMLAnchorElement.prototype.click).mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      clickedFiles.push(this)
    })

    await userService.exportData()

    expect(URL.createObjectURL).toHaveBeenCalledExactlyOnceWith(exportedFile)
    expect(clickedFiles).toHaveLength(1)
    expect(clickedFiles[0]?.download).toBe('user_data.json')
    expect(clickedFiles[0]?.href).toBe('blob:account-export')
    expect(document.querySelector('a[download="user_data.json"]')).toBeNull()
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    await vi.runAllTimersAsync()
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:account-export')
  })

  it('does not offer a file when the export request fails', async () => {
    vi.mocked(apiClient.post).mockRejectedValueOnce(new Error('export unavailable'))

    await expect(userService.exportData()).rejects.toThrow('export unavailable')

    expect(URL.createObjectURL).not.toHaveBeenCalled()
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled()
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  })
})
