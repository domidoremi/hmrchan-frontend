import { createApp, nextTick, type App } from 'vue'
import { createPinia, disposePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import { useToastStore } from '@/stores/toast'

vi.mock('@/stores', async () => ({
  useToastStore: (await import('@/stores/toast')).useToastStore,
  useThemeStore: () => ({ resolvedTheme: { value: 'light', __v_isRef: true } }),
  useSettingsStore: () => ({
    settings: { value: { appearancePreset: 'apple-native' }, __v_isRef: true },
    motionMode: { value: 'full', __v_isRef: true },
  }),
}))
import ToastContainer from '../ToastContainer.vue'

const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'zh-TW', 'zh-CN', 'en', 'ja'] as const
const failureSelector = '.toast-card__message + .toast-card__message'
const createTestI18n = () =>
  createI18n({ legacy: false, locale: 'ja', fallbackLocale: 'en', messages: translations })

let app: App
let pinia: ReturnType<typeof createPinia>
let store: ReturnType<typeof useToastStore>
let i18n: ReturnType<typeof createTestI18n>
let outside: HTMLButtonElement
let host: HTMLDivElement
const dialogs: HTMLDialogElement[] = []

const settle = async () => {
  await nextTick()
  await nextTick()
}
const find = <T extends Element = HTMLElement>(selector: string) => {
  const node = document.querySelector<T>(selector)
  if (!node) throw new Error('Missing ' + selector)
  return node
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  pinia = createPinia()
  store = useToastStore(pinia)
  i18n = createTestI18n()
  outside = document.createElement('button')
  outside.textContent = 'Save'
  outside.getClientRects = () => [{ width: 80, height: 44 }] as unknown as DOMRectList
  host = document.createElement('div')
  document.body.append(outside, host)
  outside.focus()
  app = createApp(ToastContainer)
  app.use(pinia).use(i18n).mount(host)
})
afterEach(() => {
  app.unmount()
  disposePinia(pinia)
  host.remove()
  outside.remove()
  dialogs.splice(0).forEach((dialog) => dialog.remove())
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('toast action failure language', () => {
  it('retranslates a failed action in place and preserves its announcement until retry settles', async () => {
    const retry = deferred<void>()
    const action = vi
      .fn()
      .mockRejectedValueOnce(new Error('Undo request failed'))
      .mockReturnValueOnce(retry.promise)
    const id = store.info('Saved for later', 1000, {
      action: { label: 'Undo', onClick: action },
    })
    await settle()
    const button = find<HTMLButtonElement>('.toast-card__action')
    button.focus()
    button.click()
    await settle()

    const card = find('.toast-card')
    const explanation = find(failureSelector)
    const alert = find('[role=alert]')
    expect(explanation.textContent).toBe(ja.toast.actionFailed)
    expect(alert.textContent).toBe(ja.toast.actionFailed)
    expect(button.disabled).toBe(false)

    for (const locale of languageChanges) {
      i18n.global.locale.value = locale
      await settle()
      expect(store.toasts.map((toast) => toast.id)).toEqual([id])
      expect(find('.toast-card')).toBe(card)
      expect(find(failureSelector)).toBe(explanation)
      expect(find('[role=alert]')).toBe(alert)
      expect(find('.toast-card__action')).toBe(button)
      expect(document.activeElement).toBe(button)
      expect(button.disabled).toBe(false)
      expect(find('.toast-card__close').getAttribute('aria-label')).toBe(
        translations[locale].toast.close
      )
      expect(action).toHaveBeenCalledOnce()
      expect.soft(explanation.textContent).toBe(translations[locale].toast.actionFailed)
      expect.soft(alert.textContent).toBe(translations[locale].toast.actionFailed)
    }

    button.click()
    await settle()
    expect(action).toHaveBeenCalledTimes(2)
    expect(button.disabled).toBe(true)
    expect(document.querySelector(failureSelector)).toBeNull()
    expect(find('[role=alert]')).toBe(alert)
    expect(alert.textContent).toBe(ja.toast.actionFailed)

    i18n.global.locale.value = 'en'
    await settle()
    expect(button.textContent?.trim()).toBe(en.common.loading)
    expect(action).toHaveBeenCalledTimes(2)
    expect(document.querySelector(failureSelector)).toBeNull()
    expect.soft(alert.textContent).toBe(en.toast.actionFailed)
    retry.resolve(undefined)
    await settle()
    expect(store.toasts).toHaveLength(0)
    expect(document.querySelector('.toast-viewport')).toBeNull()
    expect(find('[role=alert]')).toBe(alert)
    expect(alert.textContent).toBe('')
    expect(action).toHaveBeenCalledTimes(2)
  })

  it('keeps a collapsed failure past its lifetime while changing language inside a native dialog portal', async () => {
    const action = vi.fn().mockRejectedValueOnce(new Error('Undo request failed'))
    const id = store.info('Saved for later', 1000, {
      action: { label: 'Undo', onClick: action },
    })
    await settle()
    const button = find<HTMLButtonElement>('.toast-card__action')
    button.focus()
    button.click()
    await settle()
    const viewport = find('.toast-viewport')
    const body = find('.toast-card__body')
    const explanation = find(failureSelector)
    const alert = find('[role=alert]')
    const collapse = find<HTMLButtonElement>('.toast-card__collapse')
    collapse.focus()
    collapse.click()
    await settle()
    outside.focus()
    expect(collapse.getAttribute('aria-expanded')).toBe('false')
    expect(body.style.display).toBe('none')
    expect(store.timings.get(id)?.paused).toBe(true)
    vi.advanceTimersByTime(5000)
    await settle()
    expect(store.toasts.map((toast) => toast.id)).toEqual([id])
    expect(store.timings.get(id)?.remaining).toBe(1000)

    const dialog = document.createElement('dialog')
    const languageControl = document.createElement('button')
    languageControl.textContent = 'Language'
    dialog.append(languageControl)
    document.body.append(dialog)
    dialogs.push(dialog)
    dialog.open = true
    dialog.dispatchEvent(new Event('toggle'))
    await settle()
    expect(viewport.parentElement).toBe(dialog)
    expect(find('.toast-viewport')).toBe(viewport)
    expect(find(failureSelector)).toBe(explanation)
    expect(find('[role=alert]')).toBe(alert)
    languageControl.focus()
    i18n.global.locale.value = 'zh-TW'
    await settle()
    expect(document.activeElement).toBe(languageControl)
    expect(find('.toast-card__action')).toBe(button)
    expect(action).toHaveBeenCalledOnce()
    expect.soft(explanation.textContent).toBe(zhTW.toast.actionFailed)
    expect.soft(alert.textContent).toBe(zhTW.toast.actionFailed)

    collapse.focus()
    collapse.click()
    await settle()
    expect(collapse.getAttribute('aria-expanded')).toBe('true')
    expect(body.style.display).toBe('')
    expect(find(failureSelector)).toBe(explanation)
    expect(find('.toast-card__action')).toBe(button)
    expect(store.toasts.map((toast) => toast.id)).toEqual([id])
    expect.soft(explanation.textContent).toBe(zhTW.toast.actionFailed)
    expect.soft(alert.textContent).toBe(zhTW.toast.actionFailed)
    expect(action).toHaveBeenCalledOnce()

    languageControl.focus()
    expect(store.timings.get(id)?.paused).toBe(false)
    vi.advanceTimersByTime(999)
    await settle()
    expect(store.toasts.map((toast) => toast.id)).toEqual([id])
    vi.advanceTimersByTime(1)
    await settle()
    expect(store.toasts).toHaveLength(0)
  })

  it('leaves supplied error titles and messages literal even when they look like translation keys', async () => {
    const title = 'common.error'
    const message = 'toast.actionFailed'
    const id = store.error(message, undefined, { title })
    await settle()
    const heading = find('.toast-card__title')
    const description = find('.toast-card__message')
    const alert = find('[role=alert]')
    for (const locale of languageChanges) {
      i18n.global.locale.value = locale
      await settle()
      expect(store.toasts.map((toast) => toast.id)).toEqual([id])
      expect(find('.toast-card__title')).toBe(heading)
      expect(find('.toast-card__message')).toBe(description)
      expect(find('[role=alert]')).toBe(alert)
      expect(heading.textContent).toBe(title)
      expect(description.textContent).toBe(message)
      expect(alert.textContent).toBe(title + '。' + message)
      expect(document.querySelector(failureSelector)).toBeNull()
      expect(find('.toast-card__close').getAttribute('aria-label')).toBe(
        translations[locale].toast.close
      )
    }
  })
})
