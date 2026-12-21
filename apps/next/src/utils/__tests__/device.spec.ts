import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../fingerprint', () => ({
  getDeviceFingerprint: vi.fn(),
}))

import { getDeviceInfo } from '../device'

describe('device user agent classification', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    {
      label: 'Opera on Windows with Chrome and Safari tokens',
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 OPR/112.0.0.0',
      deviceName: 'Opera on Windows',
      deviceType: 'desktop',
    },
    {
      label: 'legacy Opera on Windows',
      userAgent: 'Opera/9.80 (Windows NT 6.1; U; en) Presto/2.12.388 Version/12.18',
      deviceName: 'Opera on Windows',
      deviceType: 'desktop',
    },
    {
      label: 'Chrome on Windows',
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      deviceName: 'Chrome on Windows',
      deviceType: 'desktop',
    },
    {
      label: 'Edge on Windows with Chrome and Safari tokens',
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0',
      deviceName: 'Edge on Windows',
      deviceType: 'desktop',
    },
    {
      label: 'Firefox on Linux',
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0',
      deviceName: 'Firefox on Linux',
      deviceType: 'desktop',
    },
    {
      label: 'Safari on macOS',
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 ' +
        '(KHTML, like Gecko) Version/17.5 Safari/605.1.15',
      deviceName: 'Safari on macOS',
      deviceType: 'desktop',
    },
    {
      label: 'Chrome on Android with a Linux token',
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
      deviceName: 'Chrome on Android',
      deviceType: 'mobile',
    },
    {
      label: 'an Android tablet without a Mobile token',
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel Tablet) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      deviceName: 'Chrome on Android',
      deviceType: 'tablet',
    },
    {
      label: 'Safari on iPhone with a Mac OS X token',
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 ' +
        '(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      deviceName: 'Safari on iOS',
      deviceType: 'mobile',
    },
    {
      label: 'Safari on iPad with a Mac OS X token',
      userAgent:
        'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 ' +
        '(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      deviceName: 'Safari on iOS',
      deviceType: 'tablet',
    },
    {
      label: 'an unknown browser and operating system',
      userAgent: 'UnknownClient/1.0',
      deviceName: 'Browser on Unknown',
      deviceType: 'desktop',
    },
    {
      label: 'an empty user agent',
      userAgent: '',
      deviceName: 'Browser on Unknown',
      deviceType: 'desktop',
    },
  ])('detects $label', ({ userAgent, deviceName, deviceType }) => {
    vi.stubGlobal('navigator', { userAgent })

    expect(getDeviceInfo()).toEqual({
      device_name: deviceName,
      device_type: deviceType,
    })
  })
})
