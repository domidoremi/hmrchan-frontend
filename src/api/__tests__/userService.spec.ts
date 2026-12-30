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

it('forwards intentional profile clears and caller error handling without adding untouched fields', async () => {
  await userService.updateProfile({ bio: '' }, { skipErrorToast: true })
  expect(apiClient.patch).toHaveBeenCalledExactlyOnceWith(
    '/users/me/profile',
    { bio: '' },
    { skipErrorToast: true }
  )
})

describe('account status and deletion', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('forwards cancellation and suppresses duplicate feedback for account reads', async () => {
    const options = { signal: new AbortController().signal, skipErrorToast: true }
    await userService.getDeletionStatus(options)
    await userService.getDataSummary(options)
    expect(apiClient.get).toHaveBeenNthCalledWith(1, '/account/deletion-status', options)
    expect(apiClient.get).toHaveBeenNthCalledWith(2, '/account/data-summary', options)
  })

  it('stops before posting when the caller leaves during deletion verification', async () => {
    const controller = new AbortController()
    const verification = Promise.withResolvers<string>()
    vi.mocked(ensureVerificationToken).mockReturnValueOnce(verification.promise)
    const deletion = userService.deleteAccount('cleanup', { signal: controller.signal })
    controller.abort()
    verification.resolve('verified')
    await expect(deletion).rejects.toBe(controller.signal.reason)
    expect(ensureVerificationToken).toHaveBeenCalledExactlyOnceWith('delete_account', {
      signal: controller.signal,
    })
    expect(apiClient.post).not.toHaveBeenCalled()
  })

  it('passes the same cancellation and feedback options through a verified deletion', async () => {
    const options = { signal: new AbortController().signal, skipErrorToast: true }
    vi.mocked(ensureVerificationToken).mockResolvedValueOnce('verified')
    await userService.deleteAccount(undefined, options)
    expect(ensureVerificationToken).toHaveBeenCalledExactlyOnceWith('delete_account', {
      signal: options.signal,
    })
    expect(apiClient.post).toHaveBeenCalledExactlyOnceWith(
      '/account/delete',
      { confirm: true },
      {
        ...options,
        headers: { 'X-Verification-Token': 'verified' },
        verificationAction: 'delete_account',
      }
    )
  })
})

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

  it('preserves default profile-update request policies', async () => {
    const data = { full_name: 'Updated fixture' }

    await userService.updateProfile(data)

    expect(apiClient.patch).toHaveBeenCalledExactlyOnceWith('/users/me/profile', data, undefined)
  })

  it('forwards caller-owned feedback for profile updates', async () => {
    const data = { full_name: 'Updated fixture' }
    const options = { skipErrorToast: true }

    await userService.updateProfile(data, options)

    expect(apiClient.patch).toHaveBeenCalledExactlyOnceWith('/users/me/profile', data, options)
  })

  it.each([undefined, { skipErrorToast: true }])(
    'sends delete-account verification tokens with feedback options %o',
    async (options) => {
      vi.mocked(ensureVerificationToken).mockResolvedValueOnce('delete-token')

      await userService.deleteAccount('cleanup', options)

      expect(ensureVerificationToken).toHaveBeenCalledWith('delete_account')
      expect(apiClient.post).toHaveBeenCalledExactlyOnceWith(
        '/account/delete',
        {
          confirm: true,
          reason: 'cleanup',
        },
        {
          ...options,
          headers: {
            'X-Verification-Token': 'delete-token',
          },
          verificationAction: 'delete_account',
        }
      )
    }
  )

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

  it.each([
    ['getDeletionStatus', '/account/deletion-status'],
    ['getDataSummary', '/account/data-summary'],
  ] as const)('forwards cancellation and feedback options for %s', async (method, path) => {
    const config = { signal: new AbortController().signal, skipErrorToast: true }
    const response = { is_deleted: false, can_restore: false }
    vi.mocked(apiClient.get).mockResolvedValueOnce(response)

    await expect(userService[method](config)).resolves.toBe(response)

    expect(apiClient.get).toHaveBeenCalledExactlyOnceWith(path, config)
  })

  it.each([undefined, { skipErrorToast: true }])(
    'requests the account export as a verified file with feedback options %o',
    async (options) => {
      vi.mocked(ensureVerificationToken).mockResolvedValueOnce('export-token')
      vi.mocked(apiClient.post).mockRejectedValueOnce(new Error('export unavailable'))

      await expect(userService.exportData(options)).rejects.toThrow('export unavailable')

      expect(ensureVerificationToken).toHaveBeenCalledWith('export_data')
      expect(apiClient.post).toHaveBeenCalledExactlyOnceWith('/account/export-data', null, {
        ...options,
        headers: {
          'X-Verification-Token': 'export-token',
        },
        verificationAction: 'export_data',
        responseType: 'blob',
      })
    }
  )
})

describe('account data download', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn().mockReturnValue('blob:account-export'),
      revokeObjectURL: vi.fn(),
    })
    vi.mocked(ensureVerificationToken).mockResolvedValue('export-token')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('does not start verification if the export was already cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    await expect(userService.exportData({ signal: controller.signal })).rejects.toBe(
      controller.signal.reason
    )
    expect(ensureVerificationToken).not.toHaveBeenCalled()
    expect(apiClient.post).not.toHaveBeenCalled()
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })

  it('cancels export verification and ignores a late verification result', async () => {
    const controller = new AbortController()
    const verification = Promise.withResolvers<string>()
    vi.mocked(ensureVerificationToken).mockReturnValueOnce(verification.promise)
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const request = userService.exportData({ signal: controller.signal, skipErrorToast: true })
    controller.abort()
    verification.resolve('verified')
    await expect(request).rejects.toBe(controller.signal.reason)
    expect(ensureVerificationToken).toHaveBeenCalledExactlyOnceWith('export_data', {
      signal: controller.signal,
    })
    expect(apiClient.post).not.toHaveBeenCalled()
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })

  it('does not offer a download when a cancelled request still returns a file', async () => {
    const controller = new AbortController()
    const options = { signal: controller.signal, skipErrorToast: true }
    const file = Promise.withResolvers<Blob>()
    const started = Promise.withResolvers<void>()
    vi.mocked(apiClient.post).mockImplementationOnce(() => {
      started.resolve()
      return file.promise
    })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const request = userService.exportData(options)
    await started.promise
    controller.abort()
    file.resolve(new Blob(['{}']))
    await expect(request).rejects.toBe(controller.signal.reason)
    expect(apiClient.post).toHaveBeenCalledExactlyOnceWith('/account/export-data', null, {
      ...options,
      headers: { 'X-Verification-Token': 'export-token' },
      verificationAction: 'export_data',
      responseType: 'blob',
    })
    expect(URL.createObjectURL).not.toHaveBeenCalled()
    expect(click).not.toHaveBeenCalled()
  })

  it('downloads the returned file and releases its URL', async () => {
    const exportedFile = new Blob(['{"truncated":false,"favorites":[]}'], {
      type: 'application/json',
    })
    vi.mocked(apiClient.post).mockResolvedValueOnce(exportedFile)
    const clickedFiles: HTMLAnchorElement[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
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

  it('does not verify or request an export after cancellation', async () => {
    const controller = new AbortController()
    controller.abort()
    vi.mocked(apiClient.post).mockResolvedValue(new Blob(['{}']))
    const clickDownload = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})

    await expect(userService.exportData({ signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    })

    expect(ensureVerificationToken).not.toHaveBeenCalled()
    expect(apiClient.post).not.toHaveBeenCalled()
    expect(URL.createObjectURL).not.toHaveBeenCalled()
    expect(clickDownload).not.toHaveBeenCalled()
  })

  it('does not request an export when cancelled during verification', async () => {
    const controller = new AbortController()
    const verification = Promise.withResolvers<string>()
    vi.mocked(ensureVerificationToken).mockReturnValueOnce(verification.promise)
    vi.mocked(apiClient.post).mockResolvedValue(new Blob(['{}']))
    const clickDownload = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})
    const exportResult = userService.exportData({ signal: controller.signal })

    controller.abort()
    verification.resolve('export-token')
    await expect(exportResult).rejects.toMatchObject({ name: 'AbortError' })

    expect(apiClient.post).not.toHaveBeenCalled()
    expect(URL.createObjectURL).not.toHaveBeenCalled()
    expect(clickDownload).not.toHaveBeenCalled()
  })

  it('does not download a successful response after cancellation', async () => {
    const controller = new AbortController()
    const request = Promise.withResolvers<Blob>()
    const requestStarted = Promise.withResolvers<void>()
    vi.mocked(apiClient.post).mockImplementationOnce(() => {
      requestStarted.resolve()
      return request.promise
    })
    const clickDownload = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})
    const exportResult = userService.exportData({ signal: controller.signal, skipErrorToast: true })
    await requestStarted.promise

    controller.abort()
    request.resolve(new Blob(['{}'], { type: 'application/json' }))
    await expect(exportResult).rejects.toMatchObject({ name: 'AbortError' })

    expect(apiClient.post).toHaveBeenCalledExactlyOnceWith('/account/export-data', null, {
      signal: controller.signal,
      skipErrorToast: true,
      headers: { 'X-Verification-Token': 'export-token' },
      verificationAction: 'export_data',
      responseType: 'blob',
    })
    expect(URL.createObjectURL).not.toHaveBeenCalled()
    expect(clickDownload).not.toHaveBeenCalled()
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  })

  it('does not offer a file when the export request fails', async () => {
    vi.mocked(apiClient.post).mockRejectedValueOnce(new Error('export unavailable'))
    const clickDownload = vi.spyOn(HTMLAnchorElement.prototype, 'click')

    await expect(userService.exportData()).rejects.toThrow('export unavailable')

    expect(URL.createObjectURL).not.toHaveBeenCalled()
    expect(clickDownload).not.toHaveBeenCalled()
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  })
})
