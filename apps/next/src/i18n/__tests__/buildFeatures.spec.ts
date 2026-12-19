import { createApp, h, nextTick, type App } from 'vue'
import { resolveConfig } from 'vite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import en from '../locales/en.json'
import ja from '../locales/ja.json'
import zhCN from '../locales/zh-CN.json'
import zhTW from '../locales/zh-TW.json'

describe('i18n build features', () => {
  let app: App | undefined

  afterEach(() => {
    app?.unmount()
    app = undefined
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('preserves reactive string messages and global injection without the Legacy API', async () => {
    vi.stubEnv('VITE_CLIENT_CONTRACT_VERSION', 'i18n-build-features-test')
    const config = await resolveConfig({ logLevel: 'silent' }, 'build', 'production')
    expect(config.define?.['__VUE_I18N_LEGACY_API__']).toBe(false)
    expect(config.define?.['__INTLIFY_DROP_MESSAGE_COMPILER__']).not.toBe(true)

    vi.stubGlobal('__VUE_I18N_LEGACY_API__', config.define?.['__VUE_I18N_LEGACY_API__'])
    vi.stubGlobal('__VUE_I18N_FULL_INSTALL__', true)
    vi.stubGlobal('__INTLIFY_DROP_MESSAGE_COMPILER__', false)
    vi.stubGlobal('__INTLIFY_PROD_DEVTOOLS__', false)
    // Exercise the same feature-flagged entry used by the browser bundle.
    const { createI18n, useI18n } = await vi.importActual<typeof import('vue-i18n')>(
      'vue-i18n/dist/vue-i18n.mjs'
    )
    const messages = { en, 'zh-CN': zhCN, 'zh-TW': zhTW, ja }
    const i18n = createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })
    const target = document.createElement('div')
    app = createApp({
      setup() {
        const { t } = useI18n()
        return () => h('p', t('toast.queued', { count: 2 }))
      },
    })
    app.use(i18n)
    app.mount(target)

    expect(i18n.mode).toBe('composition')
    for (const locale of ['en', 'zh-CN', 'zh-TW', 'ja', 'en'] as const) {
      i18n.global.locale.value = locale
      await nextTick()
      expect(target.textContent).toBe(messages[locale].toast.queued.replace('{count}', '2'))
      expect(app.config.globalProperties.$t('nav.home')).toBe(messages[locale].nav.home)
      expect(i18n.global.n(1234.5)).toBe(new Intl.NumberFormat(locale).format(1234.5))
    }
  }, 30_000)
})
