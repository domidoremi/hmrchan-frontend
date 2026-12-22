import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decodeDiscussionDraft } from '@/composables/useDiscussionDraft'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import DiscussionComposer from '../DiscussionComposer.vue'

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  searchPosts: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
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
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/utils/app-update/updateBlockers', () => ({ useUpdateBlocker: vi.fn() }))
const wrappers: Array<ReturnType<typeof mount>> = []
const globalOptions = {
  mocks: { $t: (key: string) => key },
  stubs: {
    Input: {
      props: ['modelValue'],
      emits: ['update:modelValue'],
      template:
        '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
    },
    Button: { template: '<button class="submit-draft"><slot /></button>' },
    PlainTextToolbar: true,
    ThumbnailImage: true,
  },
}
const makeWrapper = (journal = false, onCreated?: () => void) => {
  const wrapper = mount(DiscussionComposer, {
    props: { journal, ...(onCreated ? { onCreated } : {}) },
    global: globalOptions,
  })
  wrappers.push(wrapper)
  return wrapper
}
beforeEach(() => {
  localStorage.clear()
  auth.user = { id: 'alice' }
  transitionAuthSessionScope('alice')
  vi.clearAllMocks()
  mocks.create.mockReset()
  mocks.searchPosts.mockReset().mockResolvedValue({ items: [] })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})
afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  vi.useRealTimers()
})
describe('discussion publishing with a saved draft', () => {
  it.each([
    { field: 'input', explicit: true, end: 'compositionend' },
    { field: 'textarea', explicit: true, end: 'change' },
    { field: 'textarea', explicit: false, end: 'input' },
    { field: 'input', explicit: false, end: 'change' },
  ])(
    'publishes only confirmed journal $field text after $end',
    async ({ field, end, explicit }) => {
      mocks.create.mockResolvedValue({ id: 'discussion-1' })
      const wrapper = makeWrapper(true)
      const form = wrapper.get('form')
      const publish = form.get<HTMLButtonElement>('button[type="submit"]')
      const title = 'Original title'
      const content = 'A complete discussion body.'
      await wrapper.get('input').setValue(title)
      await wrapper.get('textarea').setValue(content)
      const editor = wrapper.get<HTMLInputElement | HTMLTextAreaElement>(field).element
      const original = editor.value
      if (explicit) editor.dispatchEvent(new Event('compositionstart'))
      editor.value = `${original}haru`
      editor.dispatchEvent(new InputEvent('input', { isComposing: true }))
      if (explicit) editor.dispatchEvent(new Event('input'))
      await form.trigger('submit')
      expect(mocks.create).not.toHaveBeenCalled()
      expect(publish.element.disabled).toBe(true)
      expect(editor.value).toBe(`${original}haru`)

      editor.value = `${original}春`
      editor.dispatchEvent(new Event(end))
      await nextTick()
      expect(publish.element.disabled).toBe(false)
      expect(mocks.create).not.toHaveBeenCalled()
      await form.trigger('submit')
      await flushPromises()
      expect(mocks.create).toHaveBeenCalledExactlyOnceWith(
        {
          title: field === 'input' ? `${title}春` : title,
          content: field === 'textarea' ? `${content}春` : content,
          category: 'general',
        },
        expect.any(Object)
      )
      expect(wrapper.emitted('created')).toHaveLength(1)
    }
  )

  it.each([
    { requestType: 'normal', field: 'title', selector: 'input' },
    { requestType: 'normal', field: 'body', selector: 'textarea' },
    { requestType: 'fallback', field: 'title', selector: 'input' },
    { requestType: 'fallback', field: 'body', selector: 'textarea' },
  ] as const)(
    'preserves in-flight journal $field composition after a $requestType publish closes the composer',
    async ({ requestType, field, selector }) => {
      const request = Promise.withResolvers<{ id: string }>()
      if (requestType === 'fallback') {
        mocks.create.mockRejectedValueOnce(
          Object.assign(new Error('unsupported tags'), { status: 422 })
        )
      }
      mocks.create.mockReturnValueOnce(request.promise)
      const created = vi.fn()
      const publisher = makeWrapper(true, created)
      created.mockImplementation(() => publisher.unmount())
      const title = 'Original title'
      const content = 'A complete discussion body. #topic'
      await publisher.get('input').setValue(title)
      await publisher.get('textarea').setValue(content)
      vi.advanceTimersByTime(350)
      await publisher.get('form').trigger('submit')
      await flushPromises()
      const callCount = requestType === 'fallback' ? 2 : 1
      expect(mocks.create).toHaveBeenCalledTimes(callCount)
      expect(created).not.toHaveBeenCalled()

      const editor = publisher.get<HTMLInputElement | HTMLTextAreaElement>(selector).element
      const visibleDraft = `${editor.value}haru`
      editor.dispatchEvent(new Event('compositionstart'))
      editor.value = visibleDraft
      editor.dispatchEvent(new InputEvent('input', { isComposing: true }))
      await nextTick()
      expect(editor.value).toBe(visibleDraft)

      request.resolve({ id: 'discussion-1' })
      await flushPromises()
      expect(created).toHaveBeenCalledExactlyOnceWith({ id: 'discussion-1' })
      const payload = { title, content, category: 'general' }
      expect(mocks.create.mock.calls.map(([sent]) => sent)).toEqual(
        requestType === 'fallback'
          ? [{ ...payload, tags: ['topic'] }, payload]
          : [{ ...payload, tags: ['topic'] }]
      )

      const restored = makeWrapper(true)
      expect(mocks.create).toHaveBeenCalledTimes(callCount)
      expect({
        title: restored.get<HTMLInputElement>('input').element.value,
        content: restored.get<HTMLTextAreaElement>('textarea').element.value,
      }).toEqual({
        title: field === 'title' ? visibleDraft : title,
        content: field === 'body' ? visibleDraft : content,
      })
    }
  )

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

  it('clears the submitted draft when the fallback publish succeeds', async () => {
    mocks.create
      .mockRejectedValueOnce(Object.assign(new Error('unsupported tags'), { status: 422 }))
      .mockResolvedValueOnce({ id: 'discussion-1' })
    const wrapper = makeWrapper()
    await wrapper.get('input').setValue('Ready to publish')
    await wrapper.get('textarea').setValue('A complete discussion body. #topic')
    await wrapper.get('.submit-draft').trigger('click')
    await flushPromises()

    expect(mocks.create).toHaveBeenCalledTimes(2)
    expect(mocks.create).toHaveBeenLastCalledWith(
      {
        title: 'Ready to publish',
        content: 'A complete discussion body. #topic',
        category: 'general',
      },
      { signal: expect.any(AbortSignal), skipErrorToast: true }
    )
    expect(mocks.create.mock.calls[0]?.[1]?.signal).toBe(mocks.create.mock.calls[1]?.[1]?.signal)
    expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('')
    expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBeNull()
    expect(mocks.success).toHaveBeenCalledExactlyOnceWith('community.publishSuccess')
    expect(wrapper.emitted('created')).toHaveLength(1)
  })

  it.each(['normal', 'fallback'] as const)(
    'preserves another mounted composer draft when a %s publish succeeds',
    async (requestType) => {
      const request = Promise.withResolvers<{ id: string }>()
      if (requestType === 'fallback') {
        mocks.create.mockRejectedValueOnce(
          Object.assign(new Error('unsupported tags'), { status: 422 })
        )
      }
      mocks.create.mockReturnValueOnce(request.promise)
      const publisher = makeWrapper()
      const other = makeWrapper()
      const key = 'momichan:discussion-draft:v1:alice'
      const title = 'Another composer draft'
      const content = 'This newer body must survive a reload.'

      try {
        await publisher.get('input').setValue('Original title')
        await publisher.get('textarea').setValue('The original discussion body. #topic')
        vi.advanceTimersByTime(350)
        expect(decodeDiscussionDraft(localStorage.getItem(key))?.title).toBe('Original title')
        await publisher.get('.submit-draft').trigger('click')
        await flushPromises()
        expect(mocks.create).toHaveBeenCalledTimes(requestType === 'fallback' ? 2 : 1)
        expect(publisher.emitted('created')).toBeUndefined()

        await other.get('input').setValue(title)
        await other.get('textarea').setValue(content)
        vi.advanceTimersByTime(350)
        const saved = localStorage.getItem(key)
        expect(decodeDiscussionDraft(saved)).toMatchObject({ title, content })

        request.resolve({ id: 'discussion-1' })
        await flushPromises()

        expect.soft(localStorage.getItem(key)).toBe(saved)
        expect(publisher.get<HTMLInputElement>('input').element.value).toBe('')
        expect(publisher.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
        expect(mocks.success).toHaveBeenCalledExactlyOnceWith('community.publishSuccess')
        expect(mocks.error).not.toHaveBeenCalled()
        expect(publisher.emitted('created')).toEqual([[{ id: 'discussion-1' }]])
        expect(other.get<HTMLInputElement>('input').element.value).toBe(title)
        expect(other.get<HTMLTextAreaElement>('textarea').element.value).toBe(content)

        other.unmount()
        const restored = makeWrapper()
        expect.soft(restored.get<HTMLInputElement>('input').element.value).toBe(title)
        expect.soft(restored.get<HTMLTextAreaElement>('textarea').element.value).toBe(content)
      } finally {
        request.resolve({ id: 'discussion-1' })
        await flushPromises()
      }
    }
  )

  it.each(['original', 'fallback'] as const)(
    'preserves a new saved draft when an unmounted %s publish succeeds',
    async (requestType) => {
      const request = Promise.withResolvers<{ id: string }>()
      if (requestType === 'fallback') {
        mocks.create.mockRejectedValueOnce(
          Object.assign(new Error('unsupported tags'), { status: 422 })
        )
      }
      mocks.create.mockReturnValueOnce(request.promise)
      const previous = makeWrapper()
      await previous.get('input').setValue('Original title')
      await previous.get('textarea').setValue('The original discussion body. #topic')
      await previous.get('.submit-draft').trigger('click')
      await flushPromises()
      expect(mocks.create).toHaveBeenCalledTimes(requestType === 'fallback' ? 2 : 1)
      const signals = mocks.create.mock.calls.map(
        (call) => call[1]?.signal as AbortSignal | undefined
      )
      previous.unmount()
      expect(signals.every((signal) => signal?.aborted)).toBe(true)

      const current = makeWrapper()
      await current.get('input').setValue('A new saved draft')
      await current.get('textarea').setValue('This newer body must survive a reload.')
      vi.advanceTimersByTime(350)
      const saved = localStorage.getItem('momichan:discussion-draft:v1:alice')
      expect(decodeDiscussionDraft(saved)?.title).toBe('A new saved draft')

      request.resolve({ id: 'discussion-1' })
      await flushPromises()

      expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBe(saved)
      expect(mocks.success).not.toHaveBeenCalled()
      expect(previous.emitted('created')).toBeUndefined()
      current.unmount()
      const restored = makeWrapper()
      expect(restored.get<HTMLInputElement>('input').element.value).toBe('A new saved draft')
    }
  )

  it.each(['original', 'fallback'] as const)(
    'ignores a failed %s publish after the composer unmounts',
    async (requestType) => {
      const request = Promise.withResolvers<unknown>()
      if (requestType === 'fallback') {
        mocks.create.mockRejectedValueOnce(
          Object.assign(new Error('unsupported tags'), { status: 422 })
        )
      }
      mocks.create.mockReturnValueOnce(request.promise)
      const wrapper = makeWrapper()
      await wrapper.get('input').setValue('Original title')
      await wrapper.get('textarea').setValue('The original discussion body. #topic')
      await wrapper.get('.submit-draft').trigger('click')
      await flushPromises()
      wrapper.unmount()

      request.reject(Object.assign(new Error('unsupported tags'), { status: 422 }))
      await flushPromises()

      expect(mocks.create).toHaveBeenCalledTimes(requestType === 'fallback' ? 2 : 1)
      expect(mocks.success).not.toHaveBeenCalled()
      expect(mocks.error).not.toHaveBeenCalled()
      expect(wrapper.emitted('created')).toBeUndefined()
    }
  )
})

describe.each(['original', 'fallback'] as const)(
  'discussion %s submission lifecycle',
  (requestType) => {
    describe.each(['session', 'owner', 'deactivation'] as const)('after %s changes', (change) => {
      it.each(['resolve', 'reject'] as const)(
        'ignores an old %s and preserves a replacement submission and draft',
        async (outcome) => {
          const previous = Promise.withResolvers<{ id: string }>()
          const current = Promise.withResolvers<{ id: string }>()
          if (requestType === 'fallback') {
            mocks.create.mockRejectedValueOnce(
              Object.assign(new Error('unsupported tags'), { status: 422 })
            )
          }
          mocks.create.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
          const active = ref(true)
          const host = mount(
            defineComponent({
              setup: () => () =>
                h(KeepAlive, null, {
                  default: () => (active.value ? h(DiscussionComposer) : null),
                }),
            }),
            { global: globalOptions }
          )
          wrappers.push(host)
          const wrapper = host.getComponent(DiscussionComposer)
          await wrapper.get('input').setValue('Previous submission')
          await wrapper.get('textarea').setValue('A previous complete body. #topic')
          await wrapper.get('.submit-draft').trigger('click')
          await flushPromises()
          const oldCallCount = requestType === 'fallback' ? 2 : 1
          expect(mocks.create).toHaveBeenCalledTimes(oldCallCount)
          const oldSignal = mocks.create.mock.calls[oldCallCount - 1]?.[1]?.signal as
            AbortSignal | undefined

          if (change === 'session') {
            transitionAuthSessionScope('alice')
            resetPrivateSessionState()
            auth.user = { id: 'alice' }
          } else if (change === 'owner') auth.user = { id: 'bob' }
          else {
            active.value = false
            await nextTick()
            active.value = true
            await nextTick()
          }
          await wrapper.get('input').setValue('Replacement submission')
          await wrapper.get('textarea').setValue('The replacement complete body.')
          await wrapper.get('.submit-draft').trigger('click')
          expect(mocks.create).toHaveBeenCalledTimes(oldCallCount + 1)
          await wrapper.get('input').setValue('An even newer draft')
          vi.advanceTimersByTime(350)
          const saved = localStorage.getItem(`momichan:discussion-draft:v1:${auth.user.id}`)
          expect(decodeDiscussionDraft(saved)?.title).toBe('An even newer draft')

          if (outcome === 'resolve') previous.resolve({ id: 'old-discussion' })
          else
            previous.reject(Object.assign(new Error('Previous validation failed'), { status: 422 }))
          await flushPromises()

          expect(oldSignal?.aborted).toBe(true)
          expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('An even newer draft')
          expect(localStorage.getItem(`momichan:discussion-draft:v1:${auth.user.id}`)).toBe(saved)
          expect(mocks.success).not.toHaveBeenCalled()
          expect(mocks.error).not.toHaveBeenCalled()
          expect(wrapper.emitted('created')).toBeUndefined()
          await wrapper.get('.submit-draft').trigger('click')
          expect(mocks.create).toHaveBeenCalledTimes(oldCallCount + 1)

          current.resolve({ id: 'current-discussion' })
          await flushPromises()
          expect(mocks.success).toHaveBeenCalledExactlyOnceWith('community.publishSuccess')
          expect(wrapper.emitted('created')).toEqual([[{ id: 'current-discussion' }]])
          expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('An even newer draft')
        }
      )
    })
  }
)

describe('discussion draft content limits', () => {
  it('rejects a toolbar insertion at the limit without losing the saved draft tail', async () => {
    const original = `${'x'.repeat(9998)}YZ`
    const wrapper = makeWrapper()
    const textarea = wrapper.get<HTMLTextAreaElement>('textarea')
    await textarea.setValue(original)
    textarea.element.setSelectionRange(0, 0)

    wrapper.getComponent({ name: 'PlainTextToolbar' }).vm.$emit('action', 'emoji')
    await nextTick()

    expect(textarea.element.value).toHaveLength(10000)
    expect(textarea.element.value).toBe(original)
    expect(mocks.error).toHaveBeenCalledExactlyOnceWith('community.contentTooLong')
    vi.advanceTimersByTime(350)
    expect(
      decodeDiscussionDraft(localStorage.getItem('momichan:discussion-draft:v1:alice'))?.content
    ).toBe(original)

    wrapper.unmount()
    const restored = makeWrapper()
    expect(restored.get<HTMLTextAreaElement>('textarea').element.value).toBe(original)
  })

  it('allows an equal-length toolbar replacement at the limit and restores the caret', async () => {
    const original = `ab${'x'.repeat(9996)}YZ`
    const expected = `✨ ${original.slice(2)}`
    const wrapper = makeWrapper()
    const textarea = wrapper.get<HTMLTextAreaElement>('textarea')
    await textarea.setValue(original)
    textarea.element.setSelectionRange(0, 2)

    wrapper.getComponent({ name: 'PlainTextToolbar' }).vm.$emit('action', 'emoji')
    await nextTick()

    expect(textarea.element.value).toHaveLength(10000)
    expect(textarea.element.value).toBe(expected)
    expect(textarea.element.value.endsWith('YZ')).toBe(true)
    expect([textarea.element.selectionStart, textarea.element.selectionEnd]).toEqual([2, 2])
    expect(mocks.error).not.toHaveBeenCalled()
    vi.advanceTimersByTime(350)
    expect(
      decodeDiscussionDraft(localStorage.getItem('momichan:discussion-draft:v1:alice'))?.content
    ).toBe(expected)
  })

  it('rejects an oversized mention without adding its reference or losing the saved draft tail', async () => {
    mocks.searchPosts.mockResolvedValue({ items: [{ id: 'alpha-post', title: 'Alpha post' }] })
    const original = `@alpha${'x'.repeat(9992)}YZ`
    const wrapper = makeWrapper()
    const textarea = wrapper.get<HTMLTextAreaElement>('textarea')
    textarea.element.value = original
    textarea.element.setSelectionRange(6, 6)
    await textarea.trigger('input')
    vi.advanceTimersByTime(300)
    await flushPromises()

    await wrapper.get('.mention-item').trigger('click')

    expect({
      contentLength: textarea.element.value.length,
      selectedPostCount: wrapper.findAll('.selected-post-tag').length,
    }).toEqual({ contentLength: 10000, selectedPostCount: 0 })
    expect(textarea.element.value).toBe(original)
    expect(mocks.error).toHaveBeenCalledExactlyOnceWith('community.contentTooLong')
    vi.advanceTimersByTime(350)
    expect(
      decodeDiscussionDraft(localStorage.getItem('momichan:discussion-draft:v1:alice'))
    ).toMatchObject({ content: original, selectedPosts: [] })

    wrapper.unmount()
    const restored = makeWrapper()
    expect(restored.get<HTMLTextAreaElement>('textarea').element.value).toBe(original)
    expect(restored.find('.selected-post-tag').exists()).toBe(false)
  })

  it('allows an equal-length mention replacement at the limit', async () => {
    mocks.searchPosts.mockResolvedValue({ items: [{ id: 'beta-post', title: 'beta' }] })
    const original = `@alpha${'x'.repeat(9992)}YZ`
    const expected = `@beta ${original.slice(6)}`
    const wrapper = makeWrapper()
    const textarea = wrapper.get<HTMLTextAreaElement>('textarea')
    textarea.element.value = original
    textarea.element.setSelectionRange(6, 6)
    await textarea.trigger('input')
    vi.advanceTimersByTime(300)
    await flushPromises()

    await wrapper.get('.mention-item').trigger('click')

    expect(textarea.element.value).toHaveLength(10000)
    expect(textarea.element.value).toBe(expected)
    expect(textarea.element.value.endsWith('YZ')).toBe(true)
    expect(wrapper.get('.selected-post-tag').text()).toContain('@beta')
    expect(mocks.error).not.toHaveBeenCalled()
    vi.advanceTimersByTime(350)
    expect(
      decodeDiscussionDraft(localStorage.getItem('momichan:discussion-draft:v1:alice'))
    ).toMatchObject({
      content: expected,
      selectedPosts: [{ id: 'beta-post', title: 'beta' }],
    })
  })
})

describe('discussion tag keyboard input', () => {
  describe.each([
    { label: 'IME composition', isComposing: true, keyCode: 0 },
    { label: 'legacy IME confirmation', isComposing: false, keyCode: 229 },
  ])('$label', (eventOptions) => {
    it.each(['Enter', ' '])(
      'keeps %j for the input method before adding the completed tag',
      async (key) => {
        const wrapper = mount(DiscussionComposer, {
          global: { ...globalOptions, stubs: { ...globalOptions.stubs, Input: false } },
        })
        wrappers.push(wrapper)
        const input = wrapper.get<HTMLInputElement>('input.tag-input')
        await input.setValue('topic')
        await input.trigger('compositionstart')
        input.element.value = 'topic春'
        input.element.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }))

        const composingKey = new KeyboardEvent('keydown', {
          key,
          isComposing: eventOptions.isComposing,
          keyCode: eventOptions.keyCode,
          bubbles: true,
          cancelable: true,
        })
        input.element.dispatchEvent(composingKey)
        await nextTick()

        expect(composingKey.defaultPrevented).toBe(false)
        expect(wrapper.find('.tag-badge').exists()).toBe(false)
        expect(input.element.value).toBe('topic春')

        await input.trigger('compositionend')
        expect(wrapper.find('.tag-badge').exists()).toBe(false)
        const confirmedKey = new KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
        })
        input.element.dispatchEvent(confirmedKey)
        await nextTick()

        expect(confirmedKey.defaultPrevented).toBe(true)
        expect(wrapper.findAll('.tag-badge').map((tag) => tag.text().replace(/\s+/g, ' '))).toEqual(
          ['#topic春 ×']
        )
        expect(input.element.value).toBe('')
      }
    )
  })
})

describe('discussion post mentions', () => {
  it.each(['keyup', 'click', 'select'])(
    'cancels a pending mention search when %s moves the selection',
    async (eventType) => {
      const wrapper = makeWrapper()
      const textarea = wrapper.get<HTMLTextAreaElement>('textarea')
      await textarea.setValue('Before @alpha')
      vi.advanceTimersByTime(100)

      textarea.element.setSelectionRange(0, eventType === 'select' ? 2 : 0)
      await textarea.trigger(eventType, { key: 'Home' })
      vi.advanceTimersByTime(300)
      await flushPromises()

      expect(mocks.searchPosts).not.toHaveBeenCalled()
      expect(wrapper.find('.mentions-dropdown').exists()).toBe(false)
      expect(textarea.element.value).toBe('Before @alpha')
      expect(wrapper.find('.selected-post-tag').exists()).toBe(false)
    }
  )

  it('aborts an in-flight mention search when the caret moves and ignores its late result', async () => {
    const request = Promise.withResolvers<{ items: Array<{ id: string; title: string }> }>()
    mocks.searchPosts.mockReturnValueOnce(request.promise)
    const wrapper = makeWrapper()
    const textarea = wrapper.get<HTMLTextAreaElement>('textarea')
    await textarea.setValue('Before @alpha')
    vi.advanceTimersByTime(300)
    await flushPromises()
    const signal = mocks.searchPosts.mock.calls[0]?.[1].signal as AbortSignal

    textarea.element.setSelectionRange(0, 0)
    await textarea.trigger('keyup', { key: 'Home' })
    expect(signal.aborted).toBe(true)
    expect(wrapper.find('.mentions-dropdown').exists()).toBe(false)
    request.resolve({ items: [{ id: 'alpha-post', title: 'Alpha post' }] })
    await flushPromises()

    expect(wrapper.find('.mentions-dropdown').exists()).toBe(false)
    expect(textarea.element.value).toBe('Before @alpha')
    expect(wrapper.find('.selected-post-tag').exists()).toBe(false)
  })

  it.each([
    { start: 0, end: 0, selection: 'Enter' },
    { start: 0, end: 0, selection: 'click' },
    { start: 26, end: 26, selection: 'Enter' },
    { start: 26, end: 26, selection: 'click' },
    { start: 13, end: 26, selection: 'Enter' },
    { start: 13, end: 26, selection: 'click' },
  ])(
    'discards a stale mention selected with $selection after the caret moves to $start:$end',
    async ({ start, end, selection }) => {
      mocks.searchPosts.mockResolvedValue({ items: [{ id: 'alpha-post', title: 'Alpha post' }] })
      const wrapper = makeWrapper()
      const textarea = wrapper.get<HTMLTextAreaElement>('textarea')
      const original = 'Before @alphaexisting tail'
      textarea.element.value = original
      textarea.element.setSelectionRange(13, 13)
      await textarea.trigger('input')
      await textarea.trigger('keyup', { key: 'a' })
      vi.advanceTimersByTime(300)
      await flushPromises()
      expect(wrapper.get('.mention-item').text()).toContain('Alpha post')

      textarea.element.setSelectionRange(start, end)
      const event =
        selection === 'click'
          ? new MouseEvent('click', { bubbles: true, cancelable: true })
          : new KeyboardEvent('keydown', { key: selection, bubbles: true, cancelable: true })
      const target = selection === 'click' ? wrapper.get('.mention-item').element : textarea.element
      target.dispatchEvent(event)
      await nextTick()

      expect(event.defaultPrevented).toBe(false)
      expect(textarea.element.value).toBe(original)
      expect(wrapper.find('.selected-post-tag').exists()).toBe(false)
      expect(wrapper.find('.mentions-dropdown').exists()).toBe(false)
      expect([textarea.element.selectionStart, textarea.element.selectionEnd]).toEqual([start, end])
    }
  )

  it.each(['click', 'Enter'])(
    'keeps the caret after a mention selected with %s in the middle of the draft',
    async (selection) => {
      mocks.searchPosts.mockResolvedValue({ items: [{ id: 'alpha-post', title: 'Alpha post' }] })
      const wrapper = makeWrapper()
      const textarea = wrapper.get<HTMLTextAreaElement>('textarea')
      textarea.element.value = 'Before @alphaexisting tail'
      textarea.element.setSelectionRange(13, 13)
      await textarea.trigger('input')
      vi.advanceTimersByTime(300)
      await flushPromises()

      if (selection === 'click') {
        await wrapper.get('.mention-item').trigger('click')
      } else {
        await textarea.trigger('keydown', { key: selection })
      }

      expect(textarea.element.value).toBe('Before @Alpha post existing tail')
      expect(wrapper.get('.selected-post-tag').text()).toContain('@Alpha post')
      expect([textarea.element.selectionStart, textarea.element.selectionEnd]).toEqual([19, 19])
      textarea.element.setRangeText(
        'continued ',
        textarea.element.selectionStart,
        textarea.element.selectionEnd,
        'end'
      )
      await textarea.trigger('input')
      expect(textarea.element.value).toBe('Before @Alpha post continued existing tail')
    }
  )

  it.each(['ArrowDown', 'ArrowUp'])(
    'leaves %s for caret movement while mention results are loading',
    async (key) => {
      const request = Promise.withResolvers<{ items: Array<{ id: string; title: string }> }>()
      mocks.searchPosts.mockReturnValueOnce(request.promise)
      const wrapper = makeWrapper()
      const textarea = wrapper.get('textarea')
      await textarea.setValue('@alpha')
      vi.advanceTimersByTime(300)
      await flushPromises()
      expect(wrapper.find('.mentions-loading').exists()).toBe(true)

      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      textarea.element.dispatchEvent(event)
      await nextTick()
      expect(event.defaultPrevented).toBe(false)

      request.resolve({ items: [{ id: 'alpha-post', title: 'Alpha post' }] })
      await flushPromises()
      expect(wrapper.get('.mention-item.active').text()).toContain('Alpha post')
      await textarea.trigger('keydown', { key: 'Enter' })
      expect(wrapper.get('.selected-post-tag').text()).toContain('@Alpha post')
      expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('@Alpha post ')
    }
  )

  it('selects the first result when a new keyword replaces a longer result list', async () => {
    mocks.searchPosts
      .mockResolvedValueOnce({
        items: [
          { id: 'alpha-one', title: 'Alpha one' },
          { id: 'alpha-two', title: 'Alpha two' },
          { id: 'alpha-three', title: 'Alpha three' },
        ],
      })
      .mockResolvedValueOnce({ items: [{ id: 'beta-post', title: 'Beta post' }] })
    const wrapper = makeWrapper()
    const textarea = wrapper.get('textarea')
    await textarea.setValue('@alpha')
    vi.advanceTimersByTime(300)
    await flushPromises()
    await textarea.trigger('keydown', { key: 'ArrowDown' })
    await textarea.trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.get('.mention-item.active').text()).toContain('Alpha three')

    await textarea.setValue('@beta')
    vi.advanceTimersByTime(300)
    await flushPromises()
    expect(wrapper.get('.mention-item.active').text()).toContain('Beta post')
    await textarea.trigger('keydown', { key: 'Enter' })
    expect(wrapper.get('.selected-post-tag').text()).toContain('@Beta post')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('@Beta post ')
  })

  it('still cancels a loading mention search with Escape before results arrive', async () => {
    const request = Promise.withResolvers<{ items: Array<{ id: string; title: string }> }>()
    mocks.searchPosts.mockReturnValueOnce(request.promise)
    const wrapper = makeWrapper()
    const textarea = wrapper.get('textarea')
    await textarea.setValue('@alpha')
    vi.advanceTimersByTime(300)
    await flushPromises()
    expect(wrapper.find('.mentions-loading').exists()).toBe(true)
    const signal = mocks.searchPosts.mock.calls[0]?.[1].signal as AbortSignal

    await textarea.trigger('keydown', { key: 'Escape' })
    expect(signal.aborted).toBe(true)
    expect(wrapper.find('.mentions-dropdown').exists()).toBe(false)
    request.resolve({ items: [{ id: 'alpha-post', title: 'Alpha post' }] })
    await flushPromises()
    expect(wrapper.find('.mention-item').exists()).toBe(false)
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('@alpha')
  })

  describe.each([
    { label: 'IME composition', isComposing: true, keyCode: 0 },
    { label: 'legacy IME confirmation', isComposing: false, keyCode: 229 },
  ])('$label', (eventOptions) => {
    it.each(['ArrowDown', 'ArrowUp', 'Enter', 'Escape'])(
      'leaves %s to the input method while mention results are open',
      async (key) => {
        mocks.searchPosts.mockResolvedValue({
          items: [
            { id: 'alpha-post', title: 'Alpha post' },
            { id: 'beta-post', title: 'Beta post' },
          ],
        })
        const wrapper = makeWrapper()
        const textarea = wrapper.get('textarea')
        await textarea.setValue('@alpha')
        vi.advanceTimersByTime(300)
        await flushPromises()
        expect(wrapper.findAll('.mention-item')).toHaveLength(2)

        const event = new KeyboardEvent('keydown', {
          key,
          isComposing: eventOptions.isComposing,
          keyCode: eventOptions.keyCode,
          bubbles: true,
          cancelable: true,
        })
        textarea.element.dispatchEvent(event)
        await flushPromises()

        expect(event.defaultPrevented).toBe(false)
        expect(wrapper.findAll('.mention-item')).toHaveLength(2)
        expect(wrapper.find('.selected-post-tag').exists()).toBe(false)
        expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('@alpha')

        await textarea.trigger('keydown', { key: 'Enter' })
        expect(wrapper.get('.selected-post-tag').text()).toContain('@Alpha post')
      }
    )
  })

  it('cancels the keyword search when the draft is cleared', async () => {
    mocks.searchPosts.mockResolvedValue({ items: [{ id: 'alpha-post', title: 'Alpha post' }] })
    const wrapper = makeWrapper()
    await wrapper.get('textarea').setValue('@alpha')
    vi.advanceTimersByTime(100)

    await wrapper.get('.draft-strip button').trigger('click')
    vi.advanceTimersByTime(300)
    await flushPromises()

    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
    expect(mocks.searchPosts).not.toHaveBeenCalled()
    expect(wrapper.find('.mentions-dropdown').exists()).toBe(false)
  })

  it.each(['@', 'plain text'])(
    'cancels the pending keyword search when the input becomes %s',
    async (replacement) => {
      mocks.searchPosts.mockResolvedValue({ items: [{ id: 'alpha-post', title: 'Alpha post' }] })
      const wrapper = makeWrapper()
      const textarea = wrapper.get('textarea')
      await textarea.setValue('@alpha')
      vi.advanceTimersByTime(100)

      await textarea.setValue(replacement)
      vi.advanceTimersByTime(300)
      await flushPromises()

      expect(mocks.searchPosts).not.toHaveBeenCalled()
      expect(wrapper.find('.mention-item').exists()).toBe(false)
      await textarea.trigger('keydown', { key: 'Enter' })
      expect(wrapper.find('.selected-post-tag').exists()).toBe(false)
    }
  )

  it('discards an earlier response while a new keyword waits for its debounce', async () => {
    const previous = Promise.withResolvers<{ items: Array<{ id: string; title: string }> }>()
    mocks.searchPosts
      .mockReturnValueOnce(previous.promise)
      .mockResolvedValueOnce({ items: [{ id: 'beta-post', title: 'Beta post' }] })
    const wrapper = makeWrapper()
    const textarea = wrapper.get('textarea')
    await textarea.setValue('@alpha')
    vi.advanceTimersByTime(300)
    await flushPromises()
    const signal = mocks.searchPosts.mock.calls[0]?.[1].signal as AbortSignal

    await textarea.setValue('@beta')
    expect(signal.aborted).toBe(true)
    previous.resolve({ items: [{ id: 'alpha-post', title: 'Alpha post' }] })
    await flushPromises()
    expect(wrapper.find('.mention-item').exists()).toBe(false)

    vi.advanceTimersByTime(300)
    await flushPromises()
    expect(mocks.searchPosts).toHaveBeenCalledTimes(2)
    expect(mocks.searchPosts).toHaveBeenLastCalledWith(
      { q: 'beta', cursor: null, limit: 5 },
      expect.anything()
    )
    expect(wrapper.get('.mention-item').text()).toContain('Beta post')
    await textarea.trigger('keydown', { key: 'Enter' })
    expect(wrapper.get('.selected-post-tag').text()).toContain('@Beta post')
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('@Beta post ')
  })

  it('clears the loading state when an in-flight keyword is removed', async () => {
    const request = Promise.withResolvers<{ items: Array<{ id: string; title: string }> }>()
    mocks.searchPosts.mockReturnValueOnce(request.promise)
    const wrapper = makeWrapper()
    const textarea = wrapper.get('textarea')
    await textarea.setValue('@alpha')
    vi.advanceTimersByTime(300)
    await flushPromises()
    expect(wrapper.find('.mentions-loading').exists()).toBe(true)
    const signal = mocks.searchPosts.mock.calls[0]?.[1].signal as AbortSignal

    await textarea.setValue('@')
    expect(signal.aborted).toBe(true)
    expect(wrapper.find('.mentions-loading').exists()).toBe(false)
    request.resolve({ items: [{ id: 'alpha-post', title: 'Alpha post' }] })
    await flushPromises()
    expect(wrapper.find('.mention-item').exists()).toBe(false)
  })
})
