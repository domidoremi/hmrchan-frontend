import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { copyToClipboard } from '@/utils/modernAPIs'
import ErrorBoundary from '../ErrorBoundary.vue'

vi.mock('@/utils/modernAPIs', () => ({ copyToClipboard: vi.fn() }))

enableAutoUnmount(afterEach)
afterEach(() => vi.resetAllMocks())

const messages = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
const localeSequence = ['zh-CN', 'zh-TW', 'ja', 'en'] as const

async function mountFailedBoundary() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { render: () => null } }],
  })
  await router.push('/')
  const i18n = createI18n({ legacy: false, locale: 'en', messages })
  const child = defineComponent({
    setup: () => () => {
      throw new Error('The page could not render')
    },
  })
  const wrapper = mount(ErrorBoundary, {
    props: { logError: false },
    slots: { default: child },
    global: {
      plugins: [router, i18n],
      stubs: { AnimatedIcon: { template: '<span />' } },
    },
  })
  await nextTick()
  const copyButton = wrapper.get('.error-actions button:nth-child(2)')
  return { wrapper, copyButton, i18n }
}

describe('ErrorBoundary report language', () => {
  it.each(['idle', 'success', 'failure'] as const)(
    'updates the %s copy label without recreating the error or copying again',
    async (state) => {
      const { wrapper, copyButton, i18n } = await mountFailedBoundary()
      const key =
        state === 'idle' ? 'copyReport' : state === 'success' ? 'copySuccess' : 'copyFailed'
      if (state !== 'idle') {
        vi.mocked(copyToClipboard).mockResolvedValueOnce(state === 'success')
        await copyButton.trigger('click')
        await flushPromises()
      }
      expect(copyButton.text()).toBe(messages.en.error[key])

      for (const locale of localeSequence) {
        i18n.global.locale.value = locale
        await nextTick()
        expect(copyButton.text()).toBe(messages[locale].error[key])
        expect(wrapper.get('.error-message').text()).toBe('The page could not render')
        expect(wrapper.emitted('error')).toHaveLength(1)
      }
      expect(copyToClipboard).toHaveBeenCalledTimes(state === 'idle' ? 0 : 1)
    }
  )

  it.each([true, false])(
    'uses the active language when a pending copy returns %s',
    async (success) => {
      const pending = Promise.withResolvers<boolean>()
      vi.mocked(copyToClipboard).mockReturnValueOnce(pending.promise)
      const { wrapper, copyButton, i18n } = await mountFailedBoundary()
      await copyButton.trigger('click')
      i18n.global.locale.value = 'ja'
      await nextTick()
      expect(copyButton.text()).toBe(messages.ja.error.copyReport)

      pending.resolve(success)
      await flushPromises()
      const key = success ? 'copySuccess' : 'copyFailed'
      expect(copyButton.text()).toBe(messages.ja.error[key])
      i18n.global.locale.value = 'en'
      await nextTick()
      expect(copyButton.text()).toBe(messages.en.error[key])
      expect(wrapper.emitted('error')).toHaveLength(1)
      expect(copyToClipboard).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('The page could not render')
      )
    }
  )
})
