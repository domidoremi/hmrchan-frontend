import { beforeEach, describe, expect, it, vi } from 'vitest'

const swMocks = vi.hoisted(() => ({
  matchAll: vi.fn(),
  openWindow: vi.fn(),
  showNotification: vi.fn(),
}))

vi.mock('../types', () => ({
  sw: {
    location: new URL('https://momichan.com/'),
    clients: {
      matchAll: swMocks.matchAll,
      openWindow: swMocks.openWindow,
    },
    registration: {
      showNotification: swMocks.showNotification,
    },
  },
}))
vi.mock('../runtime', () => ({ swLog: vi.fn() }))

import { handleNotificationClick, handlePush, normalizePushActionUrl } from '../push'

describe('push action URL policy', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    swMocks.matchAll.mockResolvedValue([])
    swMocks.openWindow.mockResolvedValue(undefined)
    swMocks.showNotification.mockResolvedValue(undefined)
  })

  it('keeps same-origin paths and rejects external or active-content URLs', () => {
    expect(normalizePushActionUrl('/inbox?tab=security#latest')).toBe('/inbox?tab=security#latest')
    expect(normalizePushActionUrl('https://momichan.com/post/1')).toBe('/post/1')

    for (const unsafe of [
      'https://evil.example/phish',
      '//evil.example/phish',
      'javascript:alert(1)',
      'data:text/html,phish',
    ]) {
      expect(normalizePushActionUrl(unsafe)).toBe('/')
    }
  })

  it('uses fallback notification content when push data contains valid JSON null', () => {
    let completion: Promise<unknown> | undefined
    handlePush({
      data: { json: () => null },
      waitUntil(promise: Promise<unknown>) {
        completion = promise
      },
    } as never)

    expect(swMocks.showNotification).toHaveBeenCalledWith('新消息', {
      body: '您有新的内容更新',
      icon: '/icons/photo-192.png',
      badge: '/icons/photo-badge-96.png',
      data: '/',
      actions: [
        { action: 'open', title: '查看' },
        { action: 'close', title: '关闭' },
      ],
    })
    expect(completion).toBeDefined()
  })

  it('revalidates notification data at click time', async () => {
    let completion: Promise<unknown> | undefined
    handleNotificationClick({
      action: 'open',
      notification: {
        data: 'javascript:alert(1)',
        close: vi.fn(),
      } as unknown as Notification,
      waitUntil(promise: Promise<unknown>) {
        completion = promise
      },
    } as never)

    await completion
    expect(swMocks.openWindow).toHaveBeenCalledWith('/')
  })
})
