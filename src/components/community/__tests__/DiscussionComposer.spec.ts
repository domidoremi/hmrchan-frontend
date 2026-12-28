import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import DiscussionComposer from '../DiscussionComposer.vue'

const mocks = vi.hoisted(() => ({ create: vi.fn(), success: vi.fn(), error: vi.fn() }))
const auth = reactive({ user: { id: 'alice' } })
vi.mock('@/api', () => ({
  discussionService: { create: mocks.create },
  searchService: { searchPosts: vi.fn() },
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => auth,
  useToastStore: () => ({ success: mocks.success, error: mocks.error }),
}))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/utils/app-update/updateBlockers', () => ({ useUpdateBlocker: vi.fn() }))
const wrappers: Array<ReturnType<typeof mount>> = []
const draftKey = 'momichan:discussion-draft:v1:alice'
const makeWrapper = (journal = false) => {
  const wrapper = mount(DiscussionComposer, {
    props: { journal },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        Input: {
          props: ['modelValue'],
          emits: ['update:modelValue'],
          template:
            '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
        },
        Textarea: {
          props: ['modelValue'],
          emits: ['update:modelValue'],
          template:
            '<textarea :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
        },
        Button: { template: '<button class="submit-draft"><slot /></button>' },
        PlainTextToolbar: true,
        ThumbnailImage: true,
      },
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

async function startPublishing(content = 'The original body is long enough.') {
  let resolve!: (value: unknown) => void
  let reject!: (error: Error) => void
  mocks.create.mockImplementationOnce(
    () =>
      new Promise((done, fail) => {
        resolve = done
        reject = fail
      })
  )
  const wrapper = makeWrapper(true)
  await wrapper.get('input').setValue('Original title')
  await wrapper.get('textarea').setValue(content)
  await wrapper.get('form').trigger('submit')
  return { wrapper, resolve, reject }
}

beforeEach(() => {
  localStorage.clear()
  auth.user = { id: 'alice' }
  transitionAuthSessionScope('alice')
  vi.resetAllMocks()
})
afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  transitionAuthSessionScope(null)
  vi.restoreAllMocks()
})
describe('discussion publishing with a saved draft', () => {
  it('keeps the replacement draft when a closed dialog receives a late success', async () => {
    const first = await startPublishing()
    first.wrapper.unmount()
    const next = makeWrapper(true)
    await next.get('input').setValue('Newer idea')
    next.unmount()

    first.resolve({ id: 'discussion-1' })
    await flushPromises()

    expect((makeWrapper(true).get('input').element as HTMLInputElement).value).toBe('Newer idea')
    expect(mocks.success).not.toHaveBeenCalled()
  })
  it('locks a reopened form until the receipt and clears only the published version', async () => {
    const first = await startPublishing()
    first.wrapper.unmount()
    const next = makeWrapper(true)
    const submit = next.get('button[type="submit"]')
    expect(submit.attributes('disabled')).toBeDefined()
    await next.get('form').trigger('submit')
    expect(mocks.create).toHaveBeenCalledTimes(1)

    first.resolve({ id: 'discussion-1' })
    await flushPromises()

    expect((next.get('input').element as HTMLInputElement).value).toBe('')
    expect(localStorage.getItem(draftKey)).toBeNull()
    expect(next.emitted('created')).toBeUndefined()
    await next.get('input').setValue('Another title')
    await next.get('textarea').setValue('Another complete discussion.')
    expect(submit.attributes('disabled')).toBeUndefined()
  })
  it('keeps unsaved edits in a reopened form after success', async () => {
    const first = await startPublishing()
    first.wrapper.unmount()
    const next = makeWrapper(true)
    await next.get('textarea').setValue('Changed in the new dialog.')
    first.resolve({ id: 'discussion-1' })
    await flushPromises()
    next.unmount()
    expect((makeWrapper(true).get('textarea').element as HTMLTextAreaElement).value).toBe(
      'Changed in the new dialog.'
    )
  })
  it('does not retry a stale validation response after closing and allows a manual retry', async () => {
    const first = await startPublishing('Draft with a #topic tag.')
    first.wrapper.unmount()
    const next = makeWrapper(true)
    first.reject(Object.assign(new Error('bad tag'), { status: 422 }))
    await flushPromises()
    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(mocks.error).not.toHaveBeenCalled()
    expect(next.get('button[type="submit"]').attributes('disabled')).toBeUndefined()
    mocks.create.mockResolvedValueOnce({ id: 'discussion-2' })
    await next.get('form').trigger('submit')
    await flushPromises()
    expect(next.emitted('created')).toHaveLength(1)
  })
  it('keeps the active form fallback for rejected tags', async () => {
    const first = await startPublishing('Draft with a #topic tag.')
    mocks.create.mockResolvedValueOnce({ id: 'discussion-1' })
    first.reject(Object.assign(new Error('bad tag'), { status: 422 }))
    await flushPromises()
    expect(mocks.create).toHaveBeenCalledTimes(2)
    expect(mocks.create.mock.calls[0]?.[0].tags).toEqual(['topic'])
    expect(mocks.create.mock.calls[1]?.[0]).not.toHaveProperty('tags')
    expect(first.wrapper.emitted('created')).toHaveLength(1)
    expect(localStorage.getItem(draftKey)).toBeNull()
  })
  it('does not release a later submission after the same account signs back in', async () => {
    const first = await startPublishing()
    first.wrapper.unmount()
    transitionAuthSessionScope(null)
    transitionAuthSessionScope('alice')
    const next = await startPublishing('Another session is publishing this.')
    first.resolve({ id: 'discussion-1' })
    await flushPromises()
    expect(mocks.success).not.toHaveBeenCalled()
    expect(next.wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
    expect(localStorage.getItem(draftKey)).toContain('Another session is publishing this.')
    next.resolve({ id: 'discussion-2' })
    await flushPromises()
    expect(next.wrapper.emitted('created')).toEqual([[{ id: 'discussion-2' }]])
  })
  it('removes an unchanged submission saved on close after a transient storage failure', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('quota')
    })
    const first = await startPublishing()
    expect(localStorage.getItem(draftKey)).toBeNull()
    first.wrapper.unmount()
    expect(localStorage.getItem(draftKey)).toContain('Original title')
    first.resolve({ id: 'discussion-1' })
    await flushPromises()
    expect(localStorage.getItem(draftKey)).toBeNull()
    expect(mocks.success).not.toHaveBeenCalled()
  })
  it('does not take ownership of a different record when saving the submission fails', async () => {
    const saved = JSON.stringify({
      version: 1,
      savedAt: Date.now(),
      title: 'Previous',
      content: 'Saved earlier',
    })
    localStorage.setItem(draftKey, saved)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    const first = await startPublishing()
    first.resolve({ id: 'discussion-1' })
    await flushPromises()
    expect((first.wrapper.get('input').element as HTMLInputElement).value).toBe('')
    expect(localStorage.getItem(draftKey)).toBe(saved)
    expect(first.wrapper.emitted('created')).toHaveLength(1)
  })
  it('respects a newer record saved before an unchanged editor submits', async () => {
    const original = JSON.stringify({
      version: 1,
      savedAt: Date.now() - 1000,
      title: 'Original title',
      content: 'The original body is long enough.',
    })
    localStorage.setItem(draftKey, original)
    const wrapper = makeWrapper(true)
    const newer = JSON.stringify({ ...JSON.parse(original), savedAt: Date.now() })
    localStorage.setItem(draftKey, newer)
    mocks.create.mockResolvedValueOnce({ id: 'discussion-1' })
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.emitted('created')).toHaveLength(1)
    expect(localStorage.getItem(draftKey)).toBe(newer)
  })
  it('retains edits made while an earlier version is publishing', async () => {
    let resolve!: (value: unknown) => void
    mocks.create.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    const wrapper = makeWrapper()
    await wrapper.find('input').setValue('Original title')
    await wrapper.find('textarea').setValue('This draft has enough content.')
    await wrapper.find('.submit-draft').trigger('click')
    await wrapper.find('input').setValue('A new version')
    resolve({ id: 'discussion-1' })
    await flushPromises()
    expect((wrapper.find('input').element as HTMLInputElement).value).toBe('A new version')
    expect(wrapper.emitted('created')).toHaveLength(1)
  })
  it('clears only the successfully submitted draft', async () => {
    mocks.create.mockResolvedValue({ id: 'discussion-1' })
    const wrapper = makeWrapper()
    await wrapper.find('input').setValue('Ready to publish')
    await wrapper.find('textarea').setValue('A complete discussion body.')
    await wrapper.find('.submit-draft').trigger('click')
    await flushPromises()
    expect((wrapper.find('input').element as HTMLInputElement).value).toBe('')
    expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBeNull()
  })
  it('retains the draft when publishing fails', async () => {
    mocks.create.mockRejectedValue(new Error('offline'))
    const wrapper = makeWrapper()
    await wrapper.find('input').setValue('Still a draft')
    await wrapper.find('textarea').setValue('This content should remain.')
    await wrapper.find('.submit-draft').trigger('click')
    await flushPromises()
    expect((wrapper.find('input').element as HTMLInputElement).value).toBe('Still a draft')
    expect(mocks.error).toHaveBeenCalled()
  })
})
