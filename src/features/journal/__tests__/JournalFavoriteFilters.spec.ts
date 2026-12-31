import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { reactive } from 'vue'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { useFavoritesStore } from '@/stores/favorites'
import JournalFavoriteFilters from '../JournalFavoriteFilters.vue'
import { journalFavoriteFilters } from '../journalRoute'
import { createJournalTestI18n } from './journalTestI18n'

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'owner' }, isAuthenticated: true },
  folders: vi.fn(),
  tags: vi.fn(),
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => mocks.auth,
  useFavoritesStore: () => useFavoritesStore(),
}))
vi.mock('@/api/favoriteService', () => ({
  favoriteService: { getFolders: mocks.folders, getTags: mocks.tags },
}))
beforeEach(() => {
  mocks.auth = reactive({ user: { id: 'owner' }, isAuthenticated: true })
  mocks.folders
    .mockReset()
    .mockResolvedValue({ folders: [{ folder_name: 'Stage / 2026', count: 5 }] })
  mocks.tags.mockReset().mockResolvedValue([{ tag: 'live & stage', count: 3 }])
})
function render(locale: 'zh-CN' | 'zh-TW' | 'en' | 'ja' = 'en') {
  const pinia = createPinia()
  const i18n = createJournalTestI18n(locale)
  const wrapper = mount(JournalFavoriteFilters, {
    attachTo: document.body,
    props: { folder: undefined, tag: undefined },
    global: { plugins: [pinia, i18n] },
  })
  onTestFinished(() => {
    wrapper.unmount()
    disposePinia(pinia)
  })
  return { wrapper, i18n }
}

it.each(['zh-CN', 'zh-TW', 'en', 'ja'] as const)(
  'labels both filters and recovery in %s',
  async (locale) => {
    const { wrapper, i18n } = render(locale)
    expect(wrapper.get('[role="status"]').text()).toBe(i18n.global.t('favorites.filtersLoading'))
    await flushPromises()
    const labels = wrapper.findAll('label')
    expect(labels.map((label) => label.get('span').text())).toEqual([
      i18n.global.t('favorites.folderLabel'),
      i18n.global.t('favorites.tagsLabel'),
    ])
    expect(labels[0]!.get('option').text()).toBe(i18n.global.t('favorites.allFolders'))
    expect(labels[1]!.get('option').text()).toBe(i18n.global.t('favorites.allTags'))
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    expect(wrapper.emitted('change')).toBeUndefined()
    await labels[0]!.get('select').setValue('folder:Stage / 2026')
    await labels[1]!.get('select').setValue('live & stage')
    expect(wrapper.emitted('change')).toEqual([
      ['folder', 'Stage / 2026'],
      ['tag', 'live & stage'],
    ])
  }
)

it('keeps an exact URL selection available even when metadata has no matching option', async () => {
  const { wrapper } = render()
  await wrapper.setProps({ folder: 'Not listed / フォト', tag: 'old & saved' })
  await flushPromises()
  const filters = wrapper.findAll<HTMLSelectElement>('select')
  expect(filters.map((filter) => filter.element.value)).toEqual([
    'folder:Not listed / フォト',
    'old & saved',
  ])
  expect(filters[0]!.get('option:checked').text()).toBe('Not listed / フォト')
  await filters[0]!.setValue('')
  expect(wrapper.emitted('change')).toEqual([['folder', '']])
})

it('reports partial metadata failure and retries without resetting the selected filters', async () => {
  mocks.tags.mockRejectedValueOnce(new Error('Offline'))
  const { wrapper, i18n } = render()
  await wrapper.setProps({ folder: 'Stage / 2026', tag: 'live & stage' })
  await flushPromises()
  expect(wrapper.get('[role="status"]').text()).toContain(i18n.global.t('favorites.filtersFailed'))
  expect(wrapper.find('option[value="folder:Stage / 2026"]').exists()).toBe(true)
  await wrapper.get('button').trigger('click')
  await flushPromises()
  expect(mocks.folders).toHaveBeenCalledTimes(2)
  expect(mocks.tags).toHaveBeenCalledTimes(2)
  expect(wrapper.find('[role="status"]').exists()).toBe(false)
  expect(
    wrapper.findAll<HTMLSelectElement>('select').map((filter) => filter.element.value)
  ).toEqual(['folder:Stage / 2026', 'live & stage'])
  expect(wrapper.emitted('change')).toBeUndefined()
})

it.each(['folder', 'tag'] as const)(
  'keeps focus on retry until the %s filter recovers',
  async (key) => {
    const request = key === 'folder' ? mocks.folders : mocks.tags
    request.mockRejectedValueOnce(new Error('Offline'))
    const { wrapper } = render()
    await flushPromises()
    const button = wrapper.get('button')
    button.element.focus()
    const loading = Promise.withResolvers<never>()
    request.mockReturnValueOnce(loading.promise)
    await button.trigger('click')
    expect(button.attributes('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(button.element)
    await button.trigger('click')
    expect(request).toHaveBeenCalledTimes(2)
    loading.reject(new Error('Still offline'))
    await flushPromises()
    expect(document.activeElement).toBe(button.element)
    expect(button.attributes('aria-disabled')).toBe('false')
    await button.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(
      wrapper.findAll('select')[key === 'folder' ? 0 : 1]!.element
    )
    expect(wrapper.find('button').exists()).toBe(false)
  }
)

it('does not take focus back if the user leaves retry while waiting', async () => {
  const pending = Promise.withResolvers<[]>()
  mocks.tags.mockRejectedValueOnce(new Error('Offline')).mockReturnValueOnce(pending.promise)
  const { wrapper } = render()
  await flushPromises()
  const retry = wrapper.get('button')
  retry.element.focus()
  await retry.trigger('click')
  const folder = wrapper.get('select').element
  folder.focus()
  pending.resolve([])
  await flushPromises()
  expect(document.activeElement).toBe(folder)
  expect(wrapper.find('button').exists()).toBe(false)
})

it('does not let a late same-account session response replace the current options', async () => {
  const old = Promise.withResolvers<{ folders: { folder_name: string; count: number }[] }>()
  mocks.folders.mockReturnValueOnce(old.promise)
  const { wrapper } = render()
  await flushPromises()
  resetPrivateSessionState()
  await flushPromises()
  expect(mocks.folders.mock.calls[0]?.[0].signal.aborted).toBe(true)
  expect(mocks.folders).toHaveBeenCalledTimes(2)
  old.resolve({ folders: [{ folder_name: 'Previous session only', count: 1 }] })
  await flushPromises()
  expect(wrapper.text()).not.toContain('Previous session only')
  expect(wrapper.text()).toContain('Stage / 2026')
  expect(wrapper.find('[role="status"]').exists()).toBe(false)
})

it('does not request metadata while signed out and loads it after sign-in', async () => {
  mocks.auth.isAuthenticated = false
  render()
  await flushPromises()
  expect(mocks.folders).not.toHaveBeenCalled()
  expect(mocks.tags).not.toHaveBeenCalled()
  mocks.auth.isAuthenticated = true
  await flushPromises()
  expect(mocks.folders).toHaveBeenCalledOnce()
  expect(mocks.tags).toHaveBeenCalledOnce()
})

it('ignores ambiguous repeated filters and preserves exact single names', () => {
  expect(journalFavoriteFilters({ folder: ['first', 'second'], tag: null })).toEqual({
    folder: undefined,
    tag: undefined,
  })
  expect(journalFavoriteFilters({ folder: ' Stage ', tag: '' })).toEqual({
    folder: ' Stage ',
    tag: undefined,
  })
  expect(journalFavoriteFilters({ folder: '' }).folder).toBeUndefined()
  expect(journalFavoriteFilters({ uncategorized: ['true', 'true'] }).folder).toBeUndefined()
  expect(journalFavoriteFilters({ uncategorized: 'false' }).folder).toBeUndefined()
  expect(journalFavoriteFilters({ uncategorized: 'true', folder: '' }).folder).toBe('')
  expect(journalFavoriteFilters({ uncategorized: 'true', folder: ' ' }).folder).toBe(' ')
})
