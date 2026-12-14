import { flushPromises, mount } from '@vue/test-utils'
import { h, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
          setup(
            _props: unknown,
            {
              emit,
              expose,
            }: { emit: (event: string, value: string) => void; expose: (value: object) => void }
          ) {
            const el = ref<HTMLTextAreaElement | null>(null)
            expose({ el })
            return () =>
              h('textarea', {
                ref: el,
                onInput: (event: Event) =>
                  emit('update:modelValue', (event.target as HTMLTextAreaElement).value),
              })
          },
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
beforeEach(() => {
  localStorage.clear()
  auth.user = { id: 'alice' }
  vi.clearAllMocks()
  mocks.searchPosts.mockReset()
  vi.useRealTimers()
})
afterEach(() => {
  vi.useRealTimers()
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
})
describe('discussion publishing with a saved draft', () => {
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
      expect(mocks.create).toHaveBeenCalledExactlyOnceWith({ title, content, category: 'general' })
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
    await body.setValue('Shorter content')
    expect(submit.element.disabled).toBe(false)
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
})
