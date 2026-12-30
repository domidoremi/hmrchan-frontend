import { flushPromises, mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('pinia', async () => {
  const actual = await vi.importActual<typeof import('pinia')>('pinia')
  const vue = await vi.importActual<typeof import('vue')>('vue')

  return {
    ...actual,
    storeToRefs: (store: Record<string, unknown>) => {
      const refs: Record<string, unknown> = {}
      for (const key of Object.keys(store)) {
        if (typeof store[key] === 'function') continue
        refs[key] = vue.toRef(store, key)
      }
      return refs
    },
  }
})

const panelMocks = vi.hoisted(() => ({
  setLocale: vi.fn(),
  loadPreferences: vi.fn(),
  resetPreferences: vi.fn(),
  replacePreferences: vi.fn(),
  resetVideoSettings: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

const authStoreState = reactive({
  isAuthenticated: true,
})

const themeStoreState = reactive({
  theme: 'auto',
  resolvedTheme: 'dark',
  setTheme: vi.fn(),
})

const settingsStoreState = reactive({
  settings: reactive({
    appearancePreset: 'apple-native',
    showHeroSection: true,
    enableAnimations: true,
    enableSwipeNavigation: true,
    animationIntensity: 'normal',
    postsPerPage: 20,
    cookieConsent: false,
    analyticsEnabled: false,
    performanceCookiesEnabled: false,
    appUpdateStrategy: 'prompt-only',
  }),
  toggleSetting: vi.fn(),
  setAppearancePreset: vi.fn(),
  setAppUpdateStrategy: vi.fn(),
  updateSetting: vi.fn(),
  setCookieConsent: vi.fn(),
  setAnalyticsEnabled: vi.fn(),
  setPerformanceCookiesEnabled: vi.fn(),
  setAnimationIntensity: vi.fn(),
})

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    locale: ref('en'),
    t: (key: string) => key,
  }),
}))

vi.mock('@/stores', () => ({
  useAuthStore: () => authStoreState,
  useThemeStore: () => themeStoreState,
  useSettingsStore: () => settingsStoreState,
  useToastStore: () => ({
    success: panelMocks.toastSuccess,
    error: panelMocks.toastError,
  }),
}))

vi.mock('@/i18n', () => ({
  setLocale: panelMocks.setLocale,
}))

vi.mock('@/config/appearance', () => ({
  getAppearancePresetSpecs: () => [
    {
      preset: 'apple-native',
    },
    {
      preset: 'fluent-workspace',
    },
  ],
}))

const hasLoadedPreferences = ref(true)
const isLoadingPreferences = ref(false)

vi.mock('@/composables/usePreferencesSync', () => ({
  usePreferencesSync: () => ({
    hasLoadedPreferences,
    isLoadingPreferences,
    isSavingPreferences: ref(false),
    loadPreferences: panelMocks.loadPreferences,
    resetPreferences: panelMocks.resetPreferences,
    replacePreferences: panelMocks.replacePreferences,
  }),
}))

vi.mock('@/composables/useVideoSettings', () => ({
  useVideoSettings: () => ({
    resetSettings: panelMocks.resetVideoSettings,
  }),
}))

import SettingsPanel from '../SettingsPanel.vue'

const settingsPanelSource = readFileSync(
  resolve(process.cwd(), 'src/components/layout/SettingsPanel.vue'),
  'utf8'
)
const settingsPanelStyles = readFileSync(
  resolve(process.cwd(), 'src/styles/components/settings-panel.css'),
  'utf8'
)
const letterbookStyles = readFileSync(
  resolve(process.cwd(), 'src/styles/stage-letterbook.css'),
  'utf8'
)

function createWrapper(props: Record<string, unknown> = {}, attachTo?: HTMLElement) {
  return mount(SettingsPanel, {
    props,
    ...(attachTo ? { attachTo } : {}),
    global: {
      mocks: {
        $t: (key: string) => key,
      },
      stubs: {
        transition: false,
        RouterLink: {
          props: ['to'],
          template: "<a :href=\"typeof to === 'string' ? to : '#'\"><slot /></a>",
        },
        AnimatedIcon: {
          template: '<span data-stub="animated-icon" />',
        },
        ControlButton: {
          props: ['ariaLabel'],
          emits: ['click'],
          template: `
            <button type="button" :aria-label="ariaLabel" @click="$emit('click', $event)">
              <slot name="start" />
              <slot />
              <slot name="end" />
            </button>
          `,
        },
        ThemeModeSwitch: {
          props: ['modelValue', 'resolvedTheme', 'label', 'lightLabel', 'darkLabel', 'autoLabel'],
          emits: ['update:modelValue'],
          template: `
            <div data-stub="theme-mode-switch">
              <button type="button" @click="$emit('update:modelValue', 'light')">{{ lightLabel }}</button>
              <button type="button" @click="$emit('update:modelValue', 'dark')">{{ darkLabel }}</button>
              <button type="button" @click="$emit('update:modelValue', 'auto')">{{ autoLabel }}</button>
            </div>
          `,
        },
      },
    },
  })
}

function findButtonByText(wrapper: ReturnType<typeof createWrapper>, text: string) {
  const button = wrapper
    .findAll('button')
    .find(
      (candidate) => candidate.text().includes(text) || candidate.attributes('aria-label') === text
    )

  expect(button, `Expected button containing "${text}"`).toBeTruthy()
  return button!
}

describe('SettingsPanel', () => {
  beforeEach(() => {
    hasLoadedPreferences.value = true
    isLoadingPreferences.value = false
    panelMocks.loadPreferences.mockReset()
    panelMocks.setLocale.mockReset()
    panelMocks.setLocale.mockResolvedValue(undefined)
    panelMocks.resetPreferences.mockReset()
    panelMocks.resetPreferences.mockResolvedValue(true)
    panelMocks.replacePreferences.mockReset()
    panelMocks.replacePreferences.mockResolvedValue(true)
    panelMocks.resetVideoSettings.mockReset()
    panelMocks.toastSuccess.mockReset()
    panelMocks.toastError.mockReset()
    themeStoreState.setTheme.mockReset()

    for (const method of [
      'toggleSetting',
      'setAppearancePreset',
      'setAppUpdateStrategy',
      'updateSetting',
      'setCookieConsent',
      'setAnalyticsEnabled',
      'setPerformanceCookiesEnabled',
      'setAnimationIntensity',
    ] as const) {
      settingsStoreState[method].mockReset()
    }

    authStoreState.isAuthenticated = true
    themeStoreState.theme = 'auto'
    themeStoreState.resolvedTheme = 'dark'

    Object.assign(settingsStoreState.settings, {
      appearancePreset: 'apple-native',
      showHeroSection: true,
      enableAnimations: true,
      enableSwipeNavigation: true,
      animationIntensity: 'normal',
      postsPerPage: 20,
      cookieConsent: false,
      analyticsEnabled: false,
      performanceCookiesEnabled: false,
      appUpdateStrategy: 'prompt-only',
    })
  })

  it('keeps settings panel presentation in an external scoped stylesheet', () => {
    expect(settingsPanelSource).toContain(
      '<style scoped src="../../styles/components/settings-panel.css"></style>'
    )
    expect(settingsPanelSource).not.toContain('<style scoped>\n')
    expect(settingsPanelStyles).toContain('.settings-panel {')
    expect(settingsPanelStyles).toContain('.settings-category-switcher {')
    expect(settingsPanelStyles).toContain('.toggle-btn {')
    expect(settingsPanelStyles).toContain('.reduced-motion-notice {')
    expect(settingsPanelStyles).toContain('@media (max-width: 28rem)')
    expect(settingsPanelSource).toContain('<ThemeModeSwitch')
  })

  it('renders app update strategies as a compact segmented control', () => {
    expect(settingsPanelSource).toContain('class="update-strategy-options"')
    expect(settingsPanelSource).toContain('role="radiogroup"')
    expect(settingsPanelSource).not.toContain('theme-btn-check')
    expect(settingsPanelStyles).toContain('grid-template-columns: repeat(3, minmax(0, 1fr))')
    expect(settingsPanelStyles).toContain('min-block-size: 3.25rem')
    expect(settingsPanelStyles).toContain('.update-strategy-description {')
    expect(letterbookStyles).toContain(
      '#app .settings-panel .update-strategy-option--active:focus-visible'
    )
  })

  it('exposes all update strategies and selects idle automatic updates', async () => {
    const wrapper = createWrapper({
      embedded: true,
      allowedCategories: ['system'],
    })

    const strategies = wrapper.findAll('[role="radio"]')
    expect(strategies).toHaveLength(3)
    expect(strategies[0]?.attributes('aria-checked')).toBe('true')
    expect(wrapper.get('.update-strategy-description').text()).toBe(
      'settings.appUpdatePromptOnlyDesc'
    )

    await findButtonByText(wrapper, 'settings.appUpdatePublicIdle').trigger('click')

    expect(settingsStoreState.setAppUpdateStrategy).toHaveBeenCalledWith('public-idle-refresh')
  })

  it('navigates update strategies with arrow keys and one tab stop', async () => {
    const wrapper = createWrapper({ embedded: true, allowedCategories: ['system'] }, document.body)
    try {
      const strategies = wrapper.findAll<HTMLButtonElement>('[role="radio"]')
      const expectSelection = (index: number) => {
        expect(document.activeElement).toBe(strategies[index]!.element)
        expect(strategies[index]!.attributes('aria-checked')).toBe('true')
        expect(strategies.map((strategy) => strategy.attributes('tabindex'))).toEqual(
          strategies.map((_, itemIndex) => (itemIndex === index ? '0' : '-1'))
        )
      }
      const press = async (key: string, nextIndex: number, value: string) => {
        settingsStoreState.setAppUpdateStrategy.mockImplementationOnce(() => {
          settingsStoreState.settings.appUpdateStrategy = value
        })
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        document.activeElement?.dispatchEvent(event)
        await flushPromises()
        expect(event.defaultPrevented).toBe(true)
        expect(settingsStoreState.setAppUpdateStrategy).toHaveBeenLastCalledWith(value)
        expectSelection(nextIndex)
      }

      strategies[0]!.element.focus()
      expectSelection(0)
      await press('ArrowRight', 1, 'public-idle-refresh')
      await press('ArrowDown', 2, 'aggressive-idle-refresh')
      await press('ArrowRight', 0, 'prompt-only')
      await press('ArrowLeft', 2, 'aggressive-idle-refresh')
      await press('Home', 0, 'prompt-only')
      await press('End', 2, 'aggressive-idle-refresh')
      await press('ArrowUp', 1, 'public-idle-refresh')
    } finally {
      wrapper.unmount()
    }
  })

  it('supports external scroll shell and category switching', async () => {
    const wrapper = createWrapper({
      externalScroll: true,
      allowedCategories: ['appearance', 'system'],
    })

    expect(wrapper.classes()).toContain('settings-panel--external-scroll')
    expect(wrapper.findAll('.settings-category-switcher__item')).toHaveLength(2)
    expect(wrapper.get('[role="tabpanel"]').attributes('id')).toBe(
      'settings-category-panel-appearance'
    )

    await findButtonByText(wrapper, 'settings.categorySystem').trigger('click')

    expect(wrapper.get('[role="tabpanel"]').attributes('id')).toBe('settings-category-panel-system')
    expect(findButtonByText(wrapper, 'settings.categorySystem').classes()).toContain(
      'settings-category-switcher__item--active'
    )
  })

  it.each([
    { categories: ['appearance', 'experience', 'privacy', 'system'], nextCategory: 'experience' },
    { categories: ['appearance', 'system'], nextCategory: 'system' },
  ])(
    'switches visible categories with the keyboard for $categories',
    async ({ categories, nextCategory }) => {
      const wrapper = createWrapper(
        { externalScroll: true, allowedCategories: categories },
        document.body
      )
      try {
        const tabs = wrapper.findAll<HTMLButtonElement>('[role="tab"]')
        tabs[0]!.element.focus()
        const press = async (key: string) => {
          const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
          document.activeElement?.dispatchEvent(event)
          await flushPromises()
          expect(event.defaultPrevented).toBe(true)
        }
        const expectCategory = (category: string) => {
          const selected = wrapper.get<HTMLButtonElement>('[role="tab"][aria-selected="true"]')
          expect(document.activeElement).toBe(selected.element)
          expect(selected.attributes('id')).toBe('settings-category-tab-' + category)
          expect(selected.attributes('tabindex')).toBe('0')
          expect(wrapper.findAll('[role="tab"][tabindex="0"]')).toHaveLength(1)
          expect(wrapper.get('[role="tabpanel"]').attributes('aria-labelledby')).toBe(
            selected.attributes('id')
          )
        }

        await press('ArrowRight')
        expectCategory(nextCategory)
        await press('End')
        expectCategory('system')
        await press('ArrowRight')
        expectCategory('appearance')
        await press('ArrowLeft')
        expectCategory('system')
        await press('Home')
        expectCategory('appearance')
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('exposes embedded privacy settings as named switches without an orphan tab panel', async () => {
    const wrapper = createWrapper({
      embedded: true,
      showHeader: false,
      allowedCategories: ['privacy'],
    })
    const panel = wrapper.get('.settings-panel__body')
    const keys = ['cookieConsent', 'analyticsEnabled', 'performanceCookies']
    expect(wrapper.find('[role="tablist"], [role="tabpanel"]').exists()).toBe(false)
    expect(panel.attributes('aria-labelledby')).toBeUndefined()

    const switches = keys.map((key) => findButtonByText(wrapper, `settings.${key}`))
    for (const [index, control] of switches.entries()) {
      const key = keys[index]
      expect(control.attributes('role')).toBe('switch')
      const labelId = control.attributes('aria-labelledby')
      const descriptionId = control.attributes('aria-describedby')
      expect(control.get(`[id="${labelId}"]`).text()).toBe(`settings.${key}`)
      expect(control.get(`[id="${descriptionId}"]`).text()).toBe(`settings.${key}Desc`)
      expect(control.attributes('aria-checked')).toBe('false')
    }

    Object.assign(settingsStoreState.settings, {
      cookieConsent: true,
      analyticsEnabled: true,
      performanceCookiesEnabled: true,
    })
    await flushPromises()
    expect(switches.map((control) => control.attributes('aria-checked'))).toEqual([
      'true',
      'true',
      'true',
    ])
  })

  it('exposes display settings as named switches and updates their accessible state', async () => {
    const wrapper = createWrapper({
      embedded: true,
      showHeader: false,
      allowedCategories: ['experience'],
    })
    const switches = [
      { title: 'toggleHeroSection', description: 'heroSectionDesc' },
      { title: 'toggleAnimations', description: 'animationsDesc' },
      { title: 'toggleSwipeNavigation', description: 'swipeNavigationDesc' },
    ].map(({ title, description }) => {
      const control = findButtonByText(wrapper, `settings.${title}`)
      expect(control.attributes('role')).toBe('switch')
      expect(control.attributes('aria-checked')).toBe('true')
      const labelId = control.attributes('aria-labelledby')
      const descriptionId = control.attributes('aria-describedby')
      expect(control.get(`[id="${labelId}"]`).text()).toBe(`settings.${title}`)
      expect(control.get(`[id="${descriptionId}"]`).text()).toBe(`settings.${description}`)
      return control
    })

    Object.assign(settingsStoreState.settings, {
      showHeroSection: false,
      enableAnimations: false,
      enableSwipeNavigation: false,
    })
    await flushPromises()
    expect(switches.map((control) => control.attributes('aria-checked'))).toEqual([
      'false',
      'false',
      'false',
    ])
  })

  it('forwards the active language choice while another language is loading', async () => {
    const pending = Promise.withResolvers<void>()
    panelMocks.setLocale.mockReturnValueOnce(pending.promise)
    const wrapper = createWrapper({ embedded: true })
    try {
      await findButtonByText(wrapper, '日本語').trigger('click')
      await wrapper.get('.lang-btn[aria-pressed="true"]').trigger('click')
      expect(panelMocks.setLocale.mock.calls.map(([code]) => code)).toEqual(['ja', 'en'])
    } finally {
      pending.resolve()
      await flushPromises()
      wrapper.unmount()
    }
  })

  it.each(['/about', '/contact'])('only closes on plain activation of %s', async (path) => {
    const wrapper = createWrapper({ allowedCategories: ['system'] })
    const link = wrapper.get(`a[href="${path}"]`)
    wrapper.element.addEventListener('click', (event: Event) => event.preventDefault())

    await link.trigger('click', { ctrlKey: true })
    await link.trigger('click', { metaKey: true })
    await link.trigger('click', { shiftKey: true })
    await link.trigger('click', { altKey: true })
    await link.trigger('click', { button: 1 })
    expect(wrapper.emitted('close')).toBeUndefined()

    await link.trigger('click', { button: 0 })
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('emits close and wires user actions to stores and sync helpers', async () => {
    const wrapper = createWrapper({
      embedded: true,
      allowedCategories: ['appearance', 'experience', 'privacy', 'system'],
    })

    await findButtonByText(wrapper, 'common.close').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)

    await findButtonByText(wrapper, 'settings.dark').trigger('click')
    expect(themeStoreState.setTheme).toHaveBeenCalledWith('dark')

    await findButtonByText(wrapper, '日本語').trigger('click')
    expect(panelMocks.setLocale).toHaveBeenCalledWith('ja')

    await findButtonByText(wrapper, 'settings.toggleHeroSection').trigger('click')
    await findButtonByText(wrapper, 'settings.toggleAnimations').trigger('click')
    await findButtonByText(wrapper, 'settings.toggleSwipeNavigation').trigger('click')
    expect(settingsStoreState.toggleSetting).toHaveBeenNthCalledWith(1, 'showHeroSection')
    expect(settingsStoreState.toggleSetting).toHaveBeenNthCalledWith(2, 'enableAnimations')
    expect(settingsStoreState.toggleSetting).toHaveBeenNthCalledWith(3, 'enableSwipeNavigation')

    await findButtonByText(wrapper, 'settings.cookieConsent').trigger('click')
    await findButtonByText(wrapper, 'settings.analyticsEnabled').trigger('click')
    await findButtonByText(wrapper, 'settings.performanceCookies').trigger('click')
    expect(settingsStoreState.setCookieConsent).toHaveBeenCalledWith(true)
    expect(settingsStoreState.setAnalyticsEnabled).toHaveBeenCalledWith(true)
    expect(settingsStoreState.setPerformanceCookiesEnabled).toHaveBeenCalledWith(true)

    await findButtonByText(wrapper, 'settings.replacePreferences').trigger('click')
    await findButtonByText(wrapper, 'settings.resetPreferences').trigger('click')
    await flushPromises()
    expect(panelMocks.replacePreferences).toHaveBeenCalledTimes(1)
    expect(panelMocks.resetPreferences).toHaveBeenCalledTimes(1)
    expect(panelMocks.toastSuccess).toHaveBeenCalledWith('settings.preferencesReplaced')
    expect(panelMocks.toastSuccess).toHaveBeenCalledWith('settings.preferencesReset')

    await findButtonByText(wrapper, 'settings.resetVideoSettings').trigger('click')
    expect(panelMocks.resetVideoSettings).toHaveBeenCalledTimes(1)
    expect(panelMocks.toastSuccess).toHaveBeenCalledWith('settings.videoSettingsReset')
  })

  it('offers a read-only retry until preferences load and keeps local controls usable', async () => {
    hasLoadedPreferences.value = false
    isLoadingPreferences.value = true
    const wrapper = createWrapper({ embedded: true, allowedCategories: ['experience'] })
    const actions = wrapper.get('.preferences-actions')
    expect(actions.get('[role="status"]').text()).toBe('common.loading')
    expect(actions.text()).not.toContain('settings.resetPreferences')
    expect(actions.text()).not.toContain('settings.replacePreferences')
    await findButtonByText(wrapper, '30').trigger('click')
    expect(settingsStoreState.updateSetting).toHaveBeenCalledWith('postsPerPage', 30)

    isLoadingPreferences.value = false
    await flushPromises()
    expect(actions.get('[role="status"]').text()).toBe('settings.preferencesLoadFailed')
    await findButtonByText(wrapper, 'common.retry').trigger('click')
    expect(panelMocks.loadPreferences).toHaveBeenCalledExactlyOnceWith({ silent: true })
    expect(panelMocks.resetPreferences).not.toHaveBeenCalled()
    expect(panelMocks.replacePreferences).not.toHaveBeenCalled()
    expect(panelMocks.toastSuccess).not.toHaveBeenCalled()

    hasLoadedPreferences.value = true
    await flushPromises()
    expect(actions.text()).not.toContain('common.retry')
    expect(actions.text()).toContain('settings.resetPreferences')
    expect(actions.text()).toContain('settings.replacePreferences')
  })

  it('does not report success when a sync action was skipped or superseded', async () => {
    panelMocks.replacePreferences.mockResolvedValueOnce(false)
    panelMocks.resetPreferences.mockResolvedValueOnce(false)
    const wrapper = createWrapper({ embedded: true, allowedCategories: ['experience'] })

    await findButtonByText(wrapper, 'settings.replacePreferences').trigger('click')
    await findButtonByText(wrapper, 'settings.resetPreferences').trigger('click')
    await flushPromises()

    expect(panelMocks.replacePreferences).toHaveBeenCalledTimes(1)
    expect(panelMocks.resetPreferences).toHaveBeenCalledTimes(1)
    expect(panelMocks.toastSuccess).not.toHaveBeenCalled()
  })

  it('applies an appearance preset directly', async () => {
    const wrapper = createWrapper({
      embedded: true,
      allowedCategories: ['appearance'],
    })

    await findButtonByText(wrapper, 'settings.presets.fluent-workspace').trigger('click')
    await flushPromises()

    expect(settingsStoreState.setAppearancePreset).toHaveBeenCalledWith('fluent-workspace')
  })

  it('does not report success when preference replacement was not completed', async () => {
    panelMocks.replacePreferences.mockResolvedValueOnce(false)
    const wrapper = createWrapper({ embedded: true, allowedCategories: ['experience'] })

    await findButtonByText(wrapper, 'settings.replacePreferences').trigger('click')
    await flushPromises()

    expect(panelMocks.replacePreferences).toHaveBeenCalledTimes(1)
    expect(panelMocks.toastSuccess).not.toHaveBeenCalled()
  })

  it.each([false, true])('reports reset success only when completion is %s', async (completed) => {
    panelMocks.resetPreferences.mockResolvedValueOnce(completed)
    const wrapper = createWrapper({ embedded: true, allowedCategories: ['experience'] })

    await findButtonByText(wrapper, 'settings.resetPreferences').trigger('click')
    await flushPromises()

    expect(panelMocks.resetPreferences).toHaveBeenCalledTimes(1)
    expect(panelMocks.toastSuccess.mock.calls).toEqual(
      completed ? [['settings.preferencesReset']] : []
    )
  })

  it('removes deprecated style and visual runtime controls', () => {
    const wrapper = createWrapper({
      embedded: true,
      allowedCategories: ['appearance', 'experience'],
    })

    expect(wrapper.text()).not.toContain('settings.appearanceLead')
    expect(wrapper.text()).not.toContain('settings.openStyleGallery')
    expect(wrapper.text()).not.toContain('settings.density')
    expect(wrapper.text()).not.toContain('settings.contrast')
    expect(wrapper.text()).not.toContain('settings.texture')
    expect(wrapper.text()).not.toContain('settings.backgroundEffect')
    expect(wrapper.text()).not.toContain('settings.mascotBackground')
    expect(wrapper.text()).not.toContain('settings.deskPet')
  })
})
