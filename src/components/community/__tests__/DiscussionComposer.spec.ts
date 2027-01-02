import { flushPromises, mount } from '@vue/test-utils'
import { reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import DiscussionComposer from '../DiscussionComposer.vue'

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  searchPosts: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  translate: vi.fn((key: string) => key),
}))
const auth = reactive({ user: { id: 'alice' } })
vi.mock('@/api', () => ({
  discussionService: { create: mocks.create },
  searchService: { searchPosts: mocks.searchPosts },
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => auth,
  useToastStore: () => ({ success: mocks.success, error: mocks.error }),
}))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => mocks.translate(key) }) }))
vi.mock('@/utils/app-update/updateBlockers', () => ({ useUpdateBlocker: vi.fn() }))
const draftKey = 'momichan:discussion-draft:v1:alice'
const wrappers: Array<ReturnType<typeof mount>> = []
const makeWrapper = (journal = false, attachTo?: HTMLElement) => {
  const wrapper = mount(DiscussionComposer, {
    ...(attachTo ? { attachTo } : {}),
    props: { journal },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        Button: { template: '<button class="submit-draft"><slot /></button>' },
        PlainTextToolbar: true,
        ThumbnailImage: true,
      },
    },
  })
  wrappers.push(wrapper)
  return wrapper
}
async function startSavedPublishing(content = 'The original body is long enough.') {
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
  vi.clearAllMocks()
  mocks.create.mockReset()
  mocks.searchPosts.mockReset()
  mocks.translate.mockImplementation((key: string) => key)
  vi.useRealTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  transitionAuthSessionScope(null)
})
describe('discussion publishing with a saved draft', () => {
  it('localizes journal input prompts and draft feedback without replacing the editor', async () => {
    const locale = ref('en')
    mocks.translate.mockImplementation((key) => `${locale.value}:${key}`)
    const wrapper = makeWrapper(true)
    const title = wrapper.get<HTMLInputElement>('input[name=title]')
    const body = wrapper.get<HTMLTextAreaElement>('textarea[name=body]')
    expect(wrapper.get('#dialog-title').text()).toBe('en:community.newDiscussion')
    expect(title.attributes('placeholder')).toBe('en:community.discussionTitle')
    expect(body.attributes('placeholder')).toBe('en:community.discussionPlaceholder')
    await title.setValue('Original title')
    await body.setValue('Original discussion body')
    body.element.setSelectionRange(2, 5)
    window.dispatchEvent(new Event('pagehide'))
    await wrapper.vm.$nextTick()

    expect(wrapper.get('.draft-status').text()).toBe('en:spatial.draftSaved')
    expect(wrapper.get('[data-draft-clear]').text()).toBe('en:spatial.clearDraft')
    expect(wrapper.get('button[type=submit]').text()).toContain('en:community.publish')

    locale.value = 'ja'
    await wrapper.vm.$nextTick()
    expect(wrapper.get('#dialog-title').text()).toBe('ja:community.newDiscussion')
    expect(title.attributes('placeholder')).toBe('ja:community.discussionTitle')
    expect(body.attributes('placeholder')).toBe('ja:community.discussionPlaceholder')
    expect(wrapper.get('.draft-status').text()).toBe('ja:spatial.draftSaved')
    expect(wrapper.get('[data-draft-clear]').text()).toBe('ja:spatial.clearDraft')
    expect(wrapper.get('textarea').element).toBe(body.element)
    expect(body.element.value).toBe('Original discussion body')
    expect([body.element.selectionStart, body.element.selectionEnd]).toEqual([2, 5])
    await wrapper.get('[data-draft-clear]').trigger('click')
    expect(wrapper.get('[data-draft-undo]').text()).toBe('ja:spatial.undo')
    await wrapper.get('[data-draft-undo]').trigger('click')
    expect(title.element.value).toBe('Original title')
    expect(body.element.value).toBe('Original discussion body')

    const pending = Promise.withResolvers<{ id: string }>()
    mocks.create.mockReturnValueOnce(pending.promise)
    await wrapper.get('form').trigger('submit')
    const submit = wrapper.get<HTMLButtonElement>('button[type=submit]')
    expect(submit.text()).toContain('ja:common.loading')
    expect(submit.element.disabled).toBe(true)
    locale.value = 'en'
    await wrapper.vm.$nextTick()
    expect(submit.text()).toContain('en:common.loading')
    expect(mocks.create).toHaveBeenCalledOnce()
    pending.resolve({ id: 'discussion-1' })
    await flushPromises()
    expect(submit.text()).toContain('en:community.publish')
  })

  it.each([true, false])(
    'keeps keyboard focus through clear and undo and ignores held Enter (journal=%s)',
    async (journal) => {
      const wrapper = makeWrapper(journal, document.body)
      const body = wrapper.get<HTMLTextAreaElement>('textarea')
      await body.setValue('This is my draft')
      const action = () =>
        wrapper.get<HTMLButtonElement>(
          journal ? '.compose-footer button[type=button]' : '.draft-strip button'
        )
      const pressEnter = (repeat: boolean) => {
        const event = new KeyboardEvent('keydown', {
          key: 'Enter',
          repeat,
          bubbles: true,
          cancelable: true,
        })
        action().element.dispatchEvent(event)
        return event.defaultPrevented
      }

      action().element.focus()
      expect(pressEnter(false)).toBe(false)
      await action().trigger('click')
      expect(body.element.value).toBe('')
      expect(action().text()).toBe('spatial.undo')
      expect(document.activeElement).toBe(action().element)
      expect(pressEnter(true)).toBe(true)

      expect(pressEnter(false)).toBe(false)
      await action().trigger('click')
      expect(body.element.value).toBe('This is my draft')
      expect(action().text()).toBe('spatial.clearDraft')
      expect(document.activeElement).toBe(action().element)
      expect(pressEnter(true)).toBe(true)
      expect(mocks.create).not.toHaveBeenCalled()
    }
  )

  it('localizes a journal draft storage failure when the language changes', async () => {
    const locale = ref('en')
    mocks.translate.mockImplementation((key) => `${locale.value}:${key}`)
    const wrapper = makeWrapper(true)
    await wrapper.get('input[name=title]').setValue('Unstored draft')
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('Storage unavailable')
    })
    try {
      window.dispatchEvent(new Event('pagehide'))
      await wrapper.vm.$nextTick()
      expect(wrapper.get('.draft-status').text()).toBe('en:spatial.draftFailed')
      locale.value = 'ja'
      await wrapper.vm.$nextTick()
      expect(wrapper.get('.draft-status').text()).toBe('ja:spatial.draftFailed')
      expect(wrapper.get<HTMLInputElement>('input[name=title]').element.value).toBe(
        'Unstored draft'
      )
    } finally {
      write.mockRestore()
    }
  })

  it.each([false, true])(
    'restores and undoes clearing a category-only draft (journal=%s)',
    async (journal) => {
      const wrapper = makeWrapper(journal)
      if (journal) {
        await wrapper.get('select[name=category]').setValue('question')
      } else {
        await wrapper.get('.category-btn:nth-child(2)').trigger('click')
      }
      wrapper.unmount()

      const reopened = makeWrapper(journal)
      const selectedCategory = () =>
        journal
          ? reopened.get<HTMLSelectElement>('select[name=category]').element.value
          : reopened.get('.category-btn[aria-pressed=true]').text()
      const question = journal ? 'question' : 'spatial.question'
      expect(selectedCategory()).toBe(question)
      await reopened.get(journal ? '[data-draft-clear]' : '.draft-strip button').trigger('click')
      expect(selectedCategory()).toBe(journal ? 'general' : 'spatial.general')
      await reopened.get(journal ? '[data-draft-undo]' : '.draft-strip button').trigger('click')
      expect(selectedCategory()).toBe(question)
    }
  )
  it.each(['title', 'body'])(
    'keeps a longer restored %s editable until it fits the journal limit',
    async (field) => {
      mocks.create.mockResolvedValue({ id: 'discussion-1' })
      const title = 'T'.repeat(70)
      const content = 'C'.repeat(2000)
      const draft = {
        version: 1,
        savedAt: Date.now(),
        title: field === 'title' ? `${title}!` : title,
        content: field === 'body' ? `${content}!` : content,
      }
      localStorage.setItem('momichan:discussion-draft:v1:alice', JSON.stringify(draft))
      const wrapper = makeWrapper(true)
      const submit = wrapper.get<HTMLButtonElement>('button[type=submit]')
      const input = wrapper.get<HTMLInputElement | HTMLTextAreaElement>(`[name="${field}"]`)
      await wrapper.get('form').trigger('submit')
      expect(mocks.create).not.toHaveBeenCalled()
      expect(submit.element.disabled).toBe(true)
      expect(input.element.value).toBe(field === 'title' ? draft.title : draft.content)
      expect(input.attributes('aria-invalid')).toBe('true')
      expect(wrapper.text()).toContain(field === 'title' ? '71 / 70' : '2001 / 2000')

      await input.setValue(field === 'title' ? title : content)
      expect(input.attributes('aria-invalid')).toBeUndefined()
      expect(submit.element.disabled).toBe(false)
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(mocks.create).toHaveBeenCalledExactlyOnceWith(
        { title, content, category: 'general' },
        { skipErrorToast: true }
      )
    }
  )

  it.each([
    { action: 'quote', expected: 'before > 选中🐸文字 after' },
    { action: 'code', expected: 'before ```text\n选中🐸文字\n``` after' },
  ])(
    'preserves the selected draft text and selection after $action',
    async ({ action, expected }) => {
      const wrapper = makeWrapper()
      const body = wrapper.get<HTMLTextAreaElement>('textarea')
      const selected = '选中🐸文字'
      await body.setValue('before ' + selected + ' after')
      body.element.setSelectionRange(7, 7 + selected.length)

      wrapper.getComponent({ name: 'PlainTextToolbar' }).vm.$emit('action', action)
      await wrapper.vm.$nextTick()

      expect(body.element.value).toBe(expected)
      expect(body.element.value.slice(body.element.selectionStart, body.element.selectionEnd)).toBe(
        selected
      )
    }
  )

  it('blocks a toolbar insertion beyond the full composer limit until the text is shortened', async () => {
    const wrapper = makeWrapper()
    await wrapper.get('input').setValue('Original title')
    const body = wrapper.get('textarea')
    await body.setValue('X'.repeat(10000))
    const submit = wrapper.get<HTMLButtonElement>('.submit-draft')
    expect(submit.element.disabled).toBe(false)
    wrapper.getComponent({ name: 'PlainTextToolbar' }).vm.$emit('action', 'link')
    await wrapper.vm.$nextTick()
    expect(body.attributes('aria-invalid')).toBe('true')
    expect(submit.element.disabled).toBe(true)
    const edited = body.element.value
    expect(edited).toContain('https://')
    wrapper.unmount()
    const reopened = makeWrapper()
    const restored = reopened.get('textarea')
    expect(restored.element.value).toHaveLength(edited.length)
    expect(restored.element.value).toBe(edited)
    expect(restored.attributes('aria-invalid')).toBe('true')
    const restoredSubmit = reopened.get<HTMLButtonElement>('.submit-draft')
    expect(restoredSubmit.element.disabled).toBe(true)
    await restored.setValue('Shorter content')
    expect(restoredSubmit.element.disabled).toBe(false)
  })

  async function startPublishing(journal: boolean) {
    const pending = Promise.withResolvers<{ id: string }>()
    mocks.create.mockReturnValueOnce(pending.promise)
    const wrapper = makeWrapper(journal)
    const title = wrapper.get<HTMLInputElement>('input')
    const body = wrapper.get<HTMLTextAreaElement>('textarea')
    await title.setValue('Original title')
    await body.setValue('This draft has enough content.')
    if (journal) await wrapper.get('form').trigger('submit')
    else await wrapper.get('.submit-draft').trigger('click')
    return { wrapper, title, body, pending }
  }

  it.each([
    { journal: false, editedTitle: 'A new version' },
    { journal: true, editedTitle: 'Original title' },
  ])(
    'retains the title retyped while publishing (journal=$journal)',
    async ({ journal, editedTitle }) => {
      vi.spyOn(Date, 'now').mockReturnValue(Date.now())
      const { wrapper, title, pending } = await startPublishing(journal)
      await title.setValue('')
      await title.setValue(editedTitle)
      window.dispatchEvent(new Event('pagehide'))
      pending.resolve({ id: 'discussion-1' })
      await flushPromises()
      expect(title.element.value).toBe(editedTitle)
      expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toContain(editedTitle)
      const created = { id: 'discussion-1' }
      expect(wrapper.emitted('created')).toEqual([journal ? [created, 'keep-editing'] : [created]])
      wrapper.unmount()
      expect(makeWrapper(journal).get<HTMLInputElement>('input').element.value).toBe(editedTitle)
    }
  )

  it.each([false, true])(
    'keeps the editor and unfinished composition when publishing succeeds (journal=%s)',
    async (journal) => {
      const { wrapper, title, body, pending } = await startPublishing(journal)
      await body.trigger('compositionstart')
      body.element.value += 'jixu'
      await body.trigger('input', { isComposing: true })
      pending.resolve({ id: 'discussion-1' })
      await flushPromises()
      expect(title.element.value).toBe('Original title')
      expect(body.element.value).toBe('This draft has enough content.jixu')
      const created = { id: 'discussion-1' }
      expect(wrapper.emitted('created')).toEqual([journal ? [created, 'keep-editing'] : [created]])
      const submit = wrapper.get<HTMLButtonElement>(
        journal ? 'button[type=submit]' : '.submit-draft'
      )
      expect(submit.element.disabled).toBe(true)
      body.element.value = 'This draft has enough content.继续'
      await body.trigger('compositionend')
      window.dispatchEvent(new Event('pagehide'))
      expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toContain('content.继续')
      expect(submit.element.disabled).toBe(false)
      expect(mocks.create).toHaveBeenCalledOnce()
    }
  )

  it('ignores a form submit while the title is still composing', async () => {
    const wrapper = makeWrapper(true)
    const title = wrapper.get<HTMLInputElement>('input')
    await title.setValue('Original title')
    await wrapper.get('textarea').setValue('This draft has enough content.')
    await title.trigger('compositionstart')
    title.element.value = 'Original title xin'
    await title.trigger('input', { isComposing: true })
    await wrapper.get('form').trigger('submit')
    expect(mocks.create).not.toHaveBeenCalled()
    title.element.value = 'Original title 新'
    await title.trigger('compositionend')
    mocks.create.mockResolvedValueOnce({ id: 'discussion-1' })
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(mocks.create.mock.calls[0]?.[0].title).toBe('Original title 新')
    expect(title.element.value).toBe('')
  })

  it.each([
    { change: 'replaced', savedTitle: 'Newer draft in another tab' },
    { change: 'cleared', savedTitle: null },
    { change: 'unreadable', savedTitle: 'Next local draft' },
  ])(
    'keeps new edits visible if their saved copy is $change before publication finishes',
    async ({ change, savedTitle }) => {
      const { wrapper, title, pending } = await startPublishing(true)
      await title.setValue('Next local draft')
      window.dispatchEvent(new Event('pagehide'))
      const key = 'momichan:discussion-draft:v1:alice'
      expect(localStorage.getItem(key)).toContain('Next local draft')

      const other = makeWrapper(true)
      if (change === 'replaced') {
        await other.get('input').setValue('Newer draft in another tab')
        window.dispatchEvent(new Event('pagehide'))
      } else if (change === 'cleared') {
        localStorage.removeItem(key)
      }
      const saved = localStorage.getItem(key)
      expect(saved === null ? null : JSON.parse(saved).title).toBe(savedTitle)
      if (change === 'unreadable') {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
          throw new Error('Storage unavailable')
        })
      }

      pending.resolve({ id: 'published' })
      await flushPromises()
      expect(wrapper.emitted('created')).toEqual([[{ id: 'published' }, 'keep-editing']])
      expect(wrapper.get('.draft-status').text()).toBe('spatial.draftFailed')
      expect(title.element.value).toBe('Next local draft')
      window.dispatchEvent(new Event('pagehide'))
      expect(localStorage.getItem(key)).toBe(saved)
      expect(mocks.create).toHaveBeenCalledOnce()

      await title.setValue('Local draft edited again')
      window.dispatchEvent(new Event('pagehide'))
      expect(localStorage.getItem(key)).toContain('Local draft edited again')
    }
  )

  it('protects a reopened draft from an earlier editor finishing its submission', async () => {
    const pending = Promise.withResolvers<{ id: string }>()
    mocks.create.mockReturnValueOnce(pending.promise)
    const original = makeWrapper(true)
    await original.get('input').setValue('Original title')
    await original.get('textarea').setValue('Original discussion body')
    await original.get('form').trigger('submit')
    const signal = mocks.create.mock.lastCall?.[1]?.signal
    original.unmount()

    const reopened = makeWrapper(true)
    await reopened.get('input').setValue('New draft title')
    window.dispatchEvent(new Event('pagehide'))
    const key = 'momichan:discussion-draft:v1:alice'
    expect(localStorage.getItem(key)).toContain('New draft title')
    pending.resolve({ id: 'old-discussion' })
    await flushPromises()
    expect(localStorage.getItem(key)).toContain('New draft title')
    expect(signal).toBeUndefined()
    expect(mocks.success).not.toHaveBeenCalled()
  })

  it('does not retry a stale validation error or unlock a newer submission', async () => {
    const old = Promise.withResolvers<{ id: string }>()
    const current = Promise.withResolvers<{ id: string }>()
    mocks.create.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise)
    const wrapper = makeWrapper()
    await wrapper.get('input').setValue('Old discussion')
    await wrapper.get('textarea').setValue('Original body #tag')
    const submit = wrapper.get<HTMLButtonElement>('.submit-draft')
    await submit.trigger('click')
    const signal = mocks.create.mock.lastCall?.[1]?.signal
    auth.user = { id: 'bob' }
    transitionAuthSessionScope('bob')
    await wrapper.vm.$nextTick()
    auth.user = { id: 'alice' }
    transitionAuthSessionScope('alice')
    await wrapper.vm.$nextTick()
    await wrapper.get('input').setValue('New discussion')
    await wrapper.get('textarea').setValue('New body with #tag')
    await submit.trigger('click')
    old.reject(Object.assign(new Error('Invalid tag'), { status: 422 }))
    await flushPromises()
    expect(signal).toBeUndefined()
    expect(mocks.create).toHaveBeenCalledTimes(2)
    expect(mocks.create.mock.lastCall?.[0].tags).toEqual(['tag'])
    expect(submit.element.disabled).toBe(true)
    expect(mocks.error).not.toHaveBeenCalled()
    current.resolve({ id: 'new-discussion' })
    await flushPromises()
    expect(wrapper.emitted('created')).toEqual([[{ id: 'new-discussion' }]])
  })

  it('lets the sent untagged retry finish after session reset and ignores its late error', async () => {
    const retry = Promise.withResolvers<{ id: string }>()
    mocks.create
      .mockRejectedValueOnce(Object.assign(new Error('Invalid tag'), { status: 422 }))
      .mockReturnValueOnce(retry.promise)
    const wrapper = makeWrapper()
    await wrapper.get('input').setValue('Tagged discussion')
    await wrapper.get('textarea').setValue('Original body #tag')
    await wrapper.get('.submit-draft').trigger('click')
    await flushPromises()
    expect(mocks.create).toHaveBeenCalledTimes(2)
    const config = mocks.create.mock.calls[0]?.[1]
    expect(mocks.create.mock.lastCall?.[0]).not.toHaveProperty('tags')
    expect(mocks.create.mock.lastCall?.[1]).toEqual({ skipErrorToast: true })
    resetPrivateSessionState()
    retry.reject(new Error('Offline'))
    await flushPromises()
    expect(mocks.error).not.toHaveBeenCalled()
    expect(config).toEqual({ skipErrorToast: true })
  })

  it('reports the active retry failure once and keeps the draft available', async () => {
    mocks.create
      .mockRejectedValueOnce(Object.assign(new Error('Invalid tag'), { status: 422 }))
      .mockRejectedValueOnce(new Error('Offline'))
    const wrapper = makeWrapper(true)
    await wrapper.get('input').setValue('Tagged discussion')
    await wrapper.get('textarea').setValue('Original body #tag')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(mocks.create).toHaveBeenCalledTimes(2)
    expect(mocks.error).toHaveBeenCalledExactlyOnceWith('community.publishFailed')
    expect(wrapper.get('textarea').element.value).toBe('Original body #tag')
    expect(wrapper.get<HTMLButtonElement>('button[type=submit]').element.disabled).toBe(false)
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

  it.each([
    { key: 'Enter', isComposing: true },
    { key: ' ', isComposing: true },
    { key: 'Enter', keyCode: 229 },
  ])('leaves $key to the input method when composing a tag', async (composition) => {
    const wrapper = makeWrapper()
    const field = wrapper.get<HTMLInputElement>('.tag-input')
    await field.setValue('音')
    await field.trigger('compositionstart')
    field.element.value = '音yue'
    await field.trigger('input', { isComposing: true })
    const confirm = new KeyboardEvent('keydown', { ...composition, cancelable: true })
    field.element.dispatchEvent(confirm)
    await wrapper.vm.$nextTick()
    expect(confirm.defaultPrevented).toBe(false)
    expect(wrapper.find('.tag-badge').exists()).toBe(false)
    field.element.value = '音乐'
    await field.trigger('compositionend')
    await field.trigger('keydown', { key: 'Enter' })
    expect(wrapper.get('.tag-badge').text()).toContain('#音乐')
    expect(field.element.value).toBe('')
  })

  it('restores long tags and unfinished input without merging tags with a shared prefix', async () => {
    const editor = makeWrapper()
    const field = editor.get<HTMLInputElement>('.tag-input')
    const prefix = 'w'.repeat(100)
    const tags = [prefix + '甲', prefix + '乙']
    const unfinished = 'y'.repeat(199) + '🎶'
    for (const tag of tags) {
      await field.setValue(tag)
      await field.trigger('keydown', { key: 'Enter' })
    }
    await field.setValue(unfinished)
    window.dispatchEvent(new Event('pagehide'))

    const restored = makeWrapper()
    expect(restored.get<HTMLInputElement>('.tag-input').element.value).toBe(unfinished)
    expect(restored.findAll('.tag-badge').map((badge) => badge.text())).toEqual([
      expect.stringContaining(prefix + '甲'),
      expect.stringContaining(prefix + '乙'),
    ])
    await restored.get('.tag-badge button').trigger('click')
    expect(restored.findAll('.tag-badge')).toHaveLength(1)
    expect(restored.get('.tag-badge').text()).toContain(prefix + '乙')
  })

  it('keeps an extra tag editable until a slot opens', async () => {
    const wrapper = makeWrapper()
    await wrapper.get('input').setValue('Tagged discussion')
    await wrapper.get('textarea').setValue('This body is long enough.')
    const submit = wrapper.get<HTMLButtonElement>('.submit-draft')
    const field = wrapper.get<HTMLInputElement>('.tag-input')
    for (const tag of ['one', 'two', 'three', 'four', 'five', 'six']) {
      await field.setValue(tag)
      await field.trigger('keydown', { key: ' ' })
    }
    expect(wrapper.findAll('.tag-badge')).toHaveLength(5)
    expect(field.element.value).toBe('six')
    expect(field.attributes('aria-invalid')).toBe('true')
    expect(submit.element.disabled).toBe(true)
    await wrapper.get('.tag-badge button').trigger('click')
    expect(field.attributes('aria-invalid')).toBeUndefined()
    await field.trigger('keydown', { key: 'Enter' })
    expect(wrapper.get('.tags-list').text()).toContain('#six')
    expect(field.element.value).toBe('')
    expect(submit.element.disabled).toBe(false)
    await field.setValue('#six')
    await field.trigger('keydown', { key: 'Enter' })
    expect(wrapper.findAll('.tag-badge')).toHaveLength(5)
    expect(field.element.value).toBe('')
  })

  it('does not block the journal form with a hidden tag input from a shared draft', async () => {
    const saved = {
      version: 1,
      savedAt: Date.now(),
      title: 'Discussion title',
      content: 'This body is long enough.',
      tags: ['one', 'two', 'three', 'four', 'five'],
      tagInput: 'six',
    }
    localStorage.setItem('momichan:discussion-draft:v1:alice', JSON.stringify(saved))
    const wrapper = makeWrapper(true)
    expect(wrapper.get<HTMLButtonElement>('button[type=submit]').element.disabled).toBe(false)
  })

  async function showSuggestion() {
    vi.useFakeTimers()
    mocks.searchPosts.mockResolvedValue({ items: [{ id: '1', title: 'Result' }] })
    const wrapper = makeWrapper()
    const field = wrapper.get('textarea')
    field.element.value = 'abc @old KEEP'
    field.element.setSelectionRange(8, 8)
    await field.trigger('input')
    await vi.advanceTimersByTimeAsync(300)
    expect(wrapper.get('.mention-item').text()).toBe('Result')
    return { wrapper, field }
  }

  it('restores all references selected across more than five mention searches', async () => {
    vi.useFakeTimers()
    const wrapper = makeWrapper()
    const field = wrapper.get<HTMLTextAreaElement>('textarea')
    const references = Array.from({ length: 6 }, (_, index) => ({
      id: `post-${index + 1}`,
      title: `Referenced post ${index + 1}`,
    }))
    for (const [index, reference] of references.entries()) {
      mocks.searchPosts.mockResolvedValueOnce({ items: [reference] })
      const nextText = `${field.element.value}@query-${index + 1}`
      field.element.value = nextText
      field.element.setSelectionRange(nextText.length, nextText.length)
      await field.trigger('input')
      await vi.advanceTimersByTimeAsync(300)
      await wrapper.get('.mention-item').trigger('click')
    }
    expect(wrapper.findAll('.selected-post-tag').map((tag) => tag.get('span').text())).toEqual(
      references.map(({ title }) => `@${title}`)
    )
    const content = field.element.value
    await vi.advanceTimersByTimeAsync(350)
    expect(wrapper.get('.draft-strip').text()).toContain('spatial.draftSaved')
    wrapper.unmount()

    const reopened = makeWrapper()
    expect(reopened.get<HTMLTextAreaElement>('textarea').element.value).toBe(content)
    expect(reopened.findAll('.selected-post-tag').map((tag) => tag.get('span').text())).toEqual(
      references.map(({ title }) => `@${title}`)
    )
  })

  it('does not replace subsequent text when clicking a suggestion after moving the caret', async () => {
    const { wrapper, field } = await showSuggestion()
    field.element.setSelectionRange(13, 13)
    await wrapper.get('.mention-item').trigger('click')
    expect(field.element.value).toBe('abc @old KEEP')
    expect(wrapper.find('.selected-posts').exists()).toBe(false)
    expect(wrapper.find('.mentions-dropdown').exists()).toBe(false)
  })

  it('closes suggestions when a selection extends past the query', async () => {
    const { wrapper, field } = await showSuggestion()
    field.element.setSelectionRange(8, 13)
    await field.trigger('selectionchange')
    expect(wrapper.find('.mentions-dropdown').exists()).toBe(false)
    expect(field.element.selectionEnd).toBe(13)
  })

  it('inserts a current suggestion at the caret and preserves the remaining text', async () => {
    const { wrapper, field } = await showSuggestion()
    await field.trigger('keydown', { key: 'Enter' })
    expect(field.element.value).toBe('abc @Result KEEP')
    expect(field.element.selectionStart).toBe('abc @Result '.length)
    expect(wrapper.get('.selected-posts').text()).toContain('@Result')
    expect(wrapper.find('.mentions-dropdown').exists()).toBe(false)
  })

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    'leaves Enter to the input method for %o',
    async (composition) => {
      const { wrapper, field } = await showSuggestion()
      const enter = new KeyboardEvent('keydown', { ...composition, key: 'Enter', cancelable: true })
      field.element.dispatchEvent(enter)
      await wrapper.vm.$nextTick()
      expect(enter.defaultPrevented).toBe(false)
      expect(wrapper.find('.selected-posts').exists()).toBe(false)
    }
  )

  it('drops the old query during composition and searches only the committed text', async () => {
    const { wrapper, field } = await showSuggestion()
    await field.trigger('compositionstart')
    field.element.value = '@xin'
    await field.trigger('input', { isComposing: true })
    await vi.advanceTimersByTimeAsync(300)
    expect(wrapper.find('.mentions-dropdown').exists()).toBe(false)
    expect(mocks.searchPosts).toHaveBeenCalledTimes(1)
    field.element.value = '@新'
    await field.trigger('compositionend')
    await vi.advanceTimersByTimeAsync(300)
    expect(mocks.searchPosts).toHaveBeenCalledTimes(2)
    expect(mocks.searchPosts.mock.lastCall?.[0].q).toBe('新')
  })

  it('cancels a mention request when the draft is cleared', async () => {
    vi.useFakeTimers()
    const pending = Promise.withResolvers<{ items: Array<{ id: string; title: string }> }>()
    mocks.searchPosts.mockReturnValueOnce(pending.promise)
    const wrapper = makeWrapper()
    await wrapper.get('textarea').setValue('@pending')
    await vi.advanceTimersByTimeAsync(300)
    const signal = mocks.searchPosts.mock.lastCall?.[1].signal
    await wrapper.get('.draft-strip button').trigger('click')
    pending.resolve({ items: [{ id: 'old', title: 'Old result' }] })
    await flushPromises()
    expect(signal?.aborted).toBe(true)
    expect(wrapper.find('.mentions-dropdown').exists()).toBe(false)
    expect(wrapper.get('textarea').element.value).toBe('')
  })

  it('ignores an earlier mention result after the query changes', async () => {
    vi.useFakeTimers()
    const requests: Array<{
      resolve: (value: { items: Array<{ id: string; title: string }> }) => void
      signal: AbortSignal
    }> = []
    mocks.searchPosts.mockImplementation(
      (_params: unknown, { signal }: { signal: AbortSignal }) =>
        new Promise((resolve) => requests.push({ resolve, signal }))
    )
    const wrapper = makeWrapper()
    const textarea = wrapper.find('textarea').element as HTMLTextAreaElement
    const input = async (value: string) => {
      textarea.value = value
      textarea.setSelectionRange(value.length, value.length)
      await wrapper.find('textarea').trigger('input')
    }

    await input('@old')
    await vi.advanceTimersByTimeAsync(300)
    expect(requests).toHaveLength(1)

    await input('@new')
    expect(requests[0]!.signal.aborted).toBe(true)
    requests[0]!.resolve({ items: [{ id: 'old', title: 'Old result' }] })
    await flushPromises()
    expect(wrapper.text()).not.toContain('Old result')

    await vi.advanceTimersByTimeAsync(300)
    expect(requests).toHaveLength(2)
    requests[1]!.resolve({ items: [{ id: 'new', title: 'New result' }] })
    await flushPromises()
    expect(wrapper.text()).toContain('New result')
  })

  it('cancels a pending mention search when the text leaves the mention context', async () => {
    vi.useFakeTimers()
    const wrapper = makeWrapper()
    const textarea = wrapper.find('textarea').element as HTMLTextAreaElement
    const input = async (value: string) => {
      textarea.value = value
      textarea.setSelectionRange(value.length, value.length)
      await wrapper.find('textarea').trigger('input')
    }

    await input('@pending')
    await input('plain text')
    await vi.advanceTimersByTimeAsync(300)
    expect(mocks.searchPosts).not.toHaveBeenCalled()
  })

  it('keeps the replacement draft when a closed dialog receives a late success', async () => {
    const first = await startSavedPublishing()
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
    const first = await startSavedPublishing()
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
    const first = await startSavedPublishing()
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
    const first = await startSavedPublishing('Draft with a #topic tag.')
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
    const first = await startSavedPublishing('Draft with a #topic tag.')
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
    const first = await startSavedPublishing()
    first.wrapper.unmount()
    transitionAuthSessionScope(null)
    transitionAuthSessionScope('alice')
    const next = await startSavedPublishing('Another session is publishing this.')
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
    const first = await startSavedPublishing()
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
    const first = await startSavedPublishing()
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
})

describe('journal discussion references', () => {
  const first = { id: '019420AB-0001-7000-8000-000000000001', title: 'First post' }
  const second = { id: '019420ab-0002-7000-8000-000000000002', title: 'Second post' }
  const body = 'Keep this discussion text.'
  function saveDraft(selectedPosts = [first], content = body) {
    localStorage.setItem(
      draftKey,
      JSON.stringify({
        version: 1,
        savedAt: Date.now(),
        title: 'New discussion',
        content,
        selectedPosts,
      })
    )
  }
  const readPosts = () => JSON.parse(localStorage.getItem(draftKey)!).selectedPosts
  async function search() {
    vi.useFakeTimers()
    const wrapper = makeWrapper(true, document.body)
    await wrapper.get('.reference-toggle').trigger('click')
    const input = wrapper.get<HTMLInputElement>('.reference-search')
    return { wrapper, input }
  }

  it('does not implicitly publish a restored draft when Enter is held while opening', async () => {
    saveDraft()
    const wrapper = makeWrapper(true, document.body)
    const title = wrapper.get('input[name=title]').element
    const submit = wrapper.get<HTMLButtonElement>('button[type=submit]').element
    expect(document.activeElement).toBe(title)
    expect(submit.disabled).toBe(false)
    const heldEnter = (target: Element, isComposing = false) =>
      target.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          repeat: true,
          isComposing,
          bubbles: true,
          cancelable: true,
        })
      )
    expect(heldEnter(title)).toBe(false)
    expect(heldEnter(title, true)).toBe(true)
    expect(heldEnter(wrapper.get('textarea').element)).toBe(true)
    expect(mocks.create).not.toHaveBeenCalled()
    expect(readPosts()).toEqual([first])

    mocks.create.mockResolvedValueOnce({ id: 'new' })
    submit.click()
    await flushPromises()
    expect(mocks.create).toHaveBeenCalledOnce()
    expect(mocks.create.mock.calls[0]?.[0].referenced_post_id).toBe(first.id)
  })

  it('does not publish without the reference when the server rejects it', async () => {
    saveDraft()
    mocks.create.mockRejectedValueOnce(Object.assign(new Error('Check the post'), { status: 422 }))
    const wrapper = makeWrapper(true)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(mocks.create).toHaveBeenCalledOnce()
    expect(mocks.create.mock.calls[0]?.[0].referenced_post_id).toBe(first.id)
    expect(mocks.error).toHaveBeenCalledWith('Check the post')
    expect(wrapper.emitted('created')).toBeUndefined()
    expect(readPosts()).toEqual([first])
    expect(wrapper.get('.reference-current').text()).toContain(first.title)
  })

  it('keeps the same reference in the fallback for rejected tags', async () => {
    saveDraft([first], body + ' #park')
    mocks.create
      .mockRejectedValueOnce(Object.assign(new Error('Invalid tag'), { status: 422 }))
      .mockResolvedValueOnce({ id: 'new' })
    const wrapper = makeWrapper(true)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(mocks.create).toHaveBeenCalledTimes(2)
    expect(mocks.create.mock.calls[0]?.[0].tags).toEqual(['park'])
    expect(mocks.create.mock.calls[1]?.[0]).not.toHaveProperty('tags')
    expect(mocks.create.mock.calls[1]?.[0].referenced_post_id).toBe(first.id)
    expect(wrapper.emitted('created')).toHaveLength(1)
  })

  it('attaches a public post selected by title and author, without editing the body', async () => {
    saveDraft([])
    mocks.searchPosts.mockResolvedValueOnce({
      items: [
        { ...first, author_name: 'Aki', platform_post_id: 'external' },
        { ...first, id: first.id.toLowerCase() },
        { id: 'unavailable', title: 'Not linkable' },
        { ...second, title: ' ', content: 'From the post' },
      ],
    })
    const { wrapper, input } = await search()
    expect(document.activeElement).toBe(input.element)
    await input.setValue('  park  ')
    await vi.advanceTimersByTimeAsync(299)
    expect(mocks.searchPosts).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.searchPosts).toHaveBeenCalledExactlyOnceWith(
      { q: 'park', cursor: null, limit: 5 },
      { signal: expect.any(AbortSignal), skipErrorToast: true }
    )
    const results = wrapper.findAll('.reference-option')
    expect(results).toHaveLength(2)
    expect(results[0]!.text()).toContain('Aki')
    expect(results[1]!.text()).toContain('From the post')
    await results[0]!.trigger('click')
    expect(wrapper.find('.reference-search').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.reference-toggle').element)
    expect(wrapper.get('.reference-current').text()).toContain(first.title)
    expect(wrapper.get('textarea').element.value).toBe(body)
    await vi.advanceTimersByTimeAsync(350)
    expect(readPosts()).toEqual([first])
    wrapper.unmount()
    const reopened = makeWrapper(true)
    expect(reopened.get('.reference-current').text()).toContain(first.title)
    mocks.create.mockResolvedValueOnce({ id: 'new' })
    await reopened.get('form').trigger('submit')
    await flushPromises()
    expect(mocks.create.mock.calls[0]?.[0]).toMatchObject({
      referenced_post_id: first.id,
      content: body,
    })
    expect(localStorage.getItem(draftKey)).toBeNull()
  })

  it('keeps legacy entries until an explicit replacement or removal and never reveals a hidden next choice', async () => {
    const legacy = [first, { id: 'old-2', title: 'Legacy choice' }]
    saveDraft(legacy)
    const { wrapper, input } = await search()
    expect(wrapper.get('.reference-current').text()).toContain(first.title)
    expect(wrapper.get('.reference-history').text()).toContain(
      'journal.community.firstReferenceOnly'
    )
    expect(wrapper.get('.reference-history').text()).toContain(legacy[1]!.title)
    await wrapper.get('textarea').setValue(body + ' Edit')
    await vi.advanceTimersByTimeAsync(350)
    expect(readPosts()).toEqual(legacy)
    await input.trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('.reference-search').exists()).toBe(false)
    expect(readPosts()).toEqual(legacy)
    await wrapper.get('.reference-remove').trigger('click')
    expect(wrapper.find('.reference-current').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.reference-toggle').element)
    await vi.advanceTimersByTimeAsync(350)
    expect(readPosts()).toEqual([])
    mocks.create.mockResolvedValueOnce({ id: 'new' })
    await wrapper.get('form').trigger('submit')
    expect(mocks.create.mock.calls[0]?.[0]).not.toHaveProperty('referenced_post_id')
  })

  it('keeps search separate from publishing through IME, language changes and retries', async () => {
    const locale = ref('en')
    mocks.translate.mockImplementation((key) => locale.value + ':' + key)
    saveDraft()
    mocks.searchPosts
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ items: [] })
      .mockResolvedValueOnce({ items: [second] })
    const { wrapper, input } = await search()
    await input.trigger('compositionstart')
    input.element.value = 'や'
    await input.trigger('input')
    await vi.advanceTimersByTimeAsync(350)
    expect(mocks.searchPosts).not.toHaveBeenCalled()
    input.element.value = '山'
    await input.trigger('compositionend')
    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true })
    input.element.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(true)
    await wrapper.get('form').trigger('submit')
    expect(mocks.create).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(350)
    expect(mocks.searchPosts).toHaveBeenCalledOnce()
    expect(mocks.searchPosts.mock.calls[0]?.[0].q).toBe('山')
    locale.value = 'ja'
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.reference-retry').text()).toBe('ja:common.retry')
    expect(wrapper.get('.reference-search').element).toBe(input.element)
    expect(input.element.value).toBe('山')
    await wrapper.get('.reference-retry').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('ja:common.noResults')
    expect(wrapper.get('.reference-current').text()).toContain(first.title)
    await input.setValue('park')
    await vi.advanceTimersByTimeAsync(300)
    await wrapper.get('.reference-option').trigger('click')
    await vi.advanceTimersByTimeAsync(350)
    expect(readPosts()).toEqual([second])
  })

  it.each(['cancel', 'clear', 'account', 'reset', 'unmount', 'edit'])(
    'discards late results after %s',
    async (action) => {
      saveDraft()
      const pending = Promise.withResolvers<{ items: (typeof second)[] }>()
      mocks.searchPosts.mockReturnValueOnce(pending.promise)
      const { wrapper, input } = await search()
      await input.setValue('old')
      await vi.advanceTimersByTimeAsync(300)
      const signal = mocks.searchPosts.mock.calls[0]?.[1].signal
      if (action === 'account') auth.user = { id: 'bob' }
      if (action === 'reset') resetPrivateSessionState()
      if (action === 'unmount') wrapper.unmount()
      if (action === 'cancel') await wrapper.get('.reference-toggle').trigger('click')
      if (action === 'clear') await wrapper.get('[data-draft-clear]').trigger('click')
      if (action === 'edit') await input.setValue('new')
      await wrapper.vm.$nextTick()
      expect(signal.aborted).toBe(true)
      pending.resolve({ items: [second] })
      await flushPromises()
      if (action === 'unmount') return
      expect(wrapper.find('.reference-option').exists()).toBe(false)
      expect(wrapper.find('.reference-search').exists()).toBe(action === 'edit')
      if (action === 'clear') await wrapper.get('[data-draft-undo]').trigger('click')
      expect(wrapper.text().includes(first.title)).toBe(!['account', 'reset'].includes(action))
    }
  )

  it('keeps paging past unselectable rows and focuses the first new match without repeating Enter', async () => {
    saveDraft([])
    mocks.searchPosts
      .mockResolvedValueOnce({
        items: [{ id: 'not-linkable' }],
        has_more: true,
        next_cursor: 'start+/=',
      })
      .mockResolvedValueOnce({ items: [first], has_more: true, next_cursor: 'next' })
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({
        items: [{ ...first, id: first.id.toLowerCase() }, second],
        has_more: false,
      })
    const { wrapper, input } = await search()
    await input.setValue('park')
    await vi.advanceTimersByTimeAsync(300)
    expect(wrapper.text()).not.toContain('common.noResults')
    const more = () => wrapper.get<HTMLButtonElement>('.reference-more')
    more().element.focus()
    await more().trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('.reference-option').element)
    more().element.focus()
    await more().trigger('click')
    await flushPromises()
    expect(wrapper.get('.reference-option').text()).toContain(first.title)
    const retry = wrapper.get<HTMLButtonElement>('.reference-retry')
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(mocks.searchPosts.mock.calls.map(([params]) => params.cursor)).toEqual([
      null,
      'start+/=',
      'next',
      'next',
    ])
    const options = wrapper.findAll('.reference-option')
    expect(options).toHaveLength(2)
    expect(document.activeElement).toBe(options[1]!.element)
    expect(wrapper.find('.reference-more').exists()).toBe(false)
    await options[1]!.trigger('click')
    const toggle = wrapper.get('.reference-toggle').element
    expect(document.activeElement).toBe(toggle)
    const press = (repeat: boolean) =>
      toggle.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true })
      )
    expect(press(true)).toBe(false)
    expect(press(false)).toBe(true)
    mocks.create.mockResolvedValueOnce({ id: 'new' })
    await wrapper.get('form').trigger('submit')
    expect(mocks.create.mock.calls[0]?.[0].referenced_post_id).toBe(second.id)
  })

  it('does not follow a looping cursor or mix an old page into a new search', async () => {
    const pending = Promise.withResolvers<{ items: (typeof second)[]; has_more: boolean }>()
    mocks.searchPosts
      .mockResolvedValueOnce({ items: [first], has_more: true, next_cursor: 'more' })
      .mockResolvedValueOnce({ items: [first], has_more: true, next_cursor: 'more' })
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ items: [], has_more: false })
    const { wrapper, input } = await search()
    await input.setValue('old')
    await vi.advanceTimersByTimeAsync(300)
    await wrapper.get('.reference-more').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.reference-option')).toHaveLength(1)
    expect(wrapper.find('.reference-more').exists()).toBe(false)
    await wrapper.get('.reference-retry').trigger('click')
    const signal = mocks.searchPosts.mock.lastCall?.[1].signal
    await input.setValue('new')
    expect(signal.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(300)
    pending.resolve({ items: [second], has_more: false })
    await flushPromises()
    expect(mocks.searchPosts.mock.lastCall?.[0].cursor).toBeNull()
    expect(wrapper.text()).toContain('common.noResults')
    expect(wrapper.find('.reference-option').exists()).toBe(false)
  })

  it('never searches a detached IME buffer after switching accounts', async () => {
    const { wrapper, input } = await search()
    input.element.value = 'unfinished'
    await input.trigger('compositionstart')
    auth.user = { id: 'bob' }
    transitionAuthSessionScope('bob')
    await wrapper.vm.$nextTick()
    await wrapper.get('.reference-toggle').trigger('click')
    await input.trigger('compositionend')
    await input.trigger('input')
    await vi.advanceTimersByTimeAsync(350)
    expect(mocks.searchPosts).not.toHaveBeenCalled()
    expect(wrapper.get<HTMLInputElement>('.reference-search').element.value).toBe('')
  })
})
