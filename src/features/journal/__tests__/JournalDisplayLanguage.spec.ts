import { createPinia } from 'pinia'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import JournalDisplaySettings from '../JournalDisplaySettings.vue'
import { createJournalTestI18n, type JournalTestLocale } from './journalTestI18n'

const mocks = vi.hoisted(() => ({ setLocale: vi.fn() }))
vi.mock('@/i18n', async () => {
  const { ref } = await import('vue')
  const latestLocaleChange = ref(0)
  return {
    latestLocaleChange,
    setLocale(code: JournalTestLocale) {
      latestLocaleChange.value++
      return mocks.setLocale(code)
    },
  }
})
vi.mock('@/stores', async () => {
  const { defineStore } = await import('pinia')
  return {
    useSettingsStore: (await import('@/stores/settings')).useSettingsStore,
    useThemeStore: defineStore('journal-language-theme', {
      state: () => ({ theme: 'dark' }),
      actions: {
        setTheme(value: string) {
          this.theme = value
        },
      },
    }),
  }
})

let wrapper: VueWrapper | undefined
let i18n: ReturnType<typeof createJournalTestI18n>
function start(locale: JournalTestLocale = 'en') {
  i18n = createJournalTestI18n(locale)
  wrapper = mountSettings()
}
function mountSettings() {
  return mount(JournalDisplaySettings, {
    attachTo: document.body,
    global: {
      plugins: [createPinia(), i18n],
      stubs: { AppearancePresetPicker: true },
    },
  })
}
function language(code: JournalTestLocale, panel: VueWrapper = wrapper!) {
  return panel.get<HTMLButtonElement>(`.display-language-options button:has(span[lang="${code}"])`)
}
beforeEach(() => {
  mocks.setLocale.mockReset()
  document.body.dataset['motion'] = 'reduced'
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  document.body.innerHTML = ''
  delete document.body.dataset['motion']
})

describe('swipe navigation preference', () => {
  it.each(['en', 'ja', 'zh-CN', 'zh-TW'] as const)(
    'labels the checkbox and describes its scope in %s',
    (locale) => {
      start(locale)
      const box = wrapper!.get<HTMLInputElement>('input[type="checkbox"]')
      const label = box.attributes('aria-labelledby')
      const hint = box.attributes('aria-describedby')
      expect(wrapper!.get('#' + label).text()).toBe(i18n.global.t('settings.toggleSwipeNavigation'))
      expect(wrapper!.get('#' + hint).text()).toBe(i18n.global.t('settings.swipeNavigationDesc'))
      expect(box.element.checked).toBe(true)
    }
  )

  it('shares changes between both surfaces and resets only display preferences', async () => {
    const pinia = createPinia()
    const store = useSettingsStore(pinia)
    store.updateSetting('cookieConsent', false)
    const before = store.exportPreferences()
    const host = mount(
      {
        components: { JournalDisplaySettings },
        template: '<JournalDisplaySettings /><JournalDisplaySettings />',
      },
      {
        attachTo: document.body,
        global: {
          plugins: [pinia, createJournalTestI18n()],
          stubs: { AppearancePresetPicker: true },
        },
      }
    )
    wrapper = host
    const [first, second] = host.findAllComponents(JournalDisplaySettings)
    const box = (panel: VueWrapper) => panel.get<HTMLInputElement>('input[type="checkbox"]')
    expect(box(first!).attributes('aria-describedby')).not.toBe(
      box(second!).attributes('aria-describedby')
    )
    box(first!).element.labels![0]!.click()
    await nextTick()
    expect(store.settings.enableSwipeNavigation).toBe(false)
    expect(box(second!).element.checked).toBe(false)
    expect(store.exportPreferences()).toEqual(before)
    try {
      second!.vm.reset()
      await nextTick()
      expect(box(first!).element.checked).toBe(true)
      expect(store.exportPreferences()).toEqual(before)
    } finally {
      delete document.body.dataset['textSize']
      delete document.body.dataset['archiveDensity']
      localStorage.removeItem('momichan-journal:text-size')
      localStorage.removeItem('momichan-journal:archive-density')
    }
  })
})

describe('public display language', () => {
  it.each(['en', 'ja', 'zh-CN', 'zh-TW'] as const)(
    'uses the actual %s locale and readable autonyms',
    async (locale) => {
      start(locale)
      await nextTick()
      const options = wrapper!.findAll<HTMLButtonElement>('.display-language-options button')
      expect(options.map((node) => node.text())).toEqual([
        'English',
        '日本語',
        '简体中文',
        '繁體中文',
      ])
      expect(options.filter((node) => node.attributes('aria-pressed') === 'true')).toHaveLength(1)
      expect(language(locale).attributes('aria-pressed')).toBe('true')
      expect(language(locale).element.type).toBe('button')
      expect(language(locale).element.disabled).toBe(false)
      const group = wrapper!.get('[role="group"][aria-labelledby]')
      expect(wrapper!.get(`#${group.attributes('aria-labelledby')}`).text()).toBe(
        i18n.global.t('settings.language')
      )
      expect(mocks.setLocale).not.toHaveBeenCalled()
    }
  )

  it('keeps selection and focus during a pending switch and ignores repeat requests', async () => {
    start()
    await nextTick()
    let finish!: () => void
    mocks.setLocale.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    const target = language('ja')
    target.element.focus()
    await target.trigger('click')
    await language('zh-TW').trigger('click')
    expect(mocks.setLocale).toHaveBeenCalledExactlyOnceWith('ja')
    expect(language('en').attributes('aria-pressed')).toBe('true')
    expect(target.attributes('aria-disabled')).toBe('true')
    expect(target.element.disabled).toBe(false)
    expect(wrapper!.get('fieldset.display-language-field').attributes('disabled')).toBeUndefined()
    expect(document.activeElement).toBe(target.element)
    expect(wrapper!.get('.display-language-status').text()).toBe(
      i18n.global.t('journal.appearance.languageChanging')
    )
    i18n.global.locale.value = 'ja'
    finish()
    await flushPromises()
    expect(language('ja').attributes('aria-pressed')).toBe('true')
    expect(target.attributes('aria-disabled')).toBe('false')
    expect(document.activeElement).toBe(target.element)
    expect(wrapper!.get<HTMLInputElement>('input[value="dark"]').element.checked).toBe(true)
    expect(wrapper!.get('.display-motion-options button[aria-pressed="true"]').text()).toBe(
      i18n.global.t('settings.animationReduced')
    )
  })

  it('unlocks the settings page when a newer selection in the dialog takes over', async () => {
    start()
    const first = Promise.withResolvers<void>()
    mocks.setLocale
      .mockReturnValueOnce(first.promise)
      .mockImplementation(async (code: JournalTestLocale) => {
        i18n.global.locale.value = code
      })
    await language('ja').trigger('click')
    const dialog = mountSettings()
    try {
      await language('zh-CN', dialog).trigger('click')
      await flushPromises()
      expect(language('zh-CN', dialog).attributes('aria-pressed')).toBe('true')
      expect(dialog.get('.display-language-status').text()).toBe('')
    } finally {
      dialog.unmount()
    }
    expect(language('zh-CN').attributes('aria-pressed')).toBe('true')
    expect(language('ja').attributes('aria-disabled')).toBe('false')
    expect(wrapper!.get('.display-language-status').text()).toBe('')
    first.resolve()
    await flushPromises()
    expect(wrapper!.get('.display-language-status').text()).toBe('')
    await language('zh-TW').trigger('click')
    expect(mocks.setLocale).toHaveBeenLastCalledWith('zh-TW')
  })

  it('reports the active fallback locale instead of announcing the requested language', async () => {
    start('ja')
    mocks.setLocale.mockImplementation(async () => {
      i18n.global.locale.value = 'en'
    })
    await language('zh-TW').trigger('click')
    await flushPromises()
    expect(language('en').attributes('aria-pressed')).toBe('true')
    expect(language('zh-TW').attributes('aria-pressed')).toBe('false')
    expect(wrapper!.get('.display-language-status').text()).toBe(
      i18n.global.t('journal.appearance.languageUnavailable', { language: 'English' })
    )
  })

  it('recovers from an unexpected setter rejection with the actual selection intact', async () => {
    start('ja')
    mocks.setLocale.mockRejectedValueOnce(new Error('unexpected loader failure'))
    await language('en').trigger('click')
    await flushPromises()
    expect(language('ja').attributes('aria-pressed')).toBe('true')
    expect(language('en').attributes('aria-disabled')).toBe('false')
    expect(wrapper!.get('.display-language-status').text()).toBe(
      i18n.global.t('journal.appearance.languageUnavailable', { language: '日本語' })
    )
  })

  it('does not reload the active language', async () => {
    start('zh-TW')
    await language('zh-TW').trigger('click')
    expect(mocks.setLocale).not.toHaveBeenCalled()
  })
})
