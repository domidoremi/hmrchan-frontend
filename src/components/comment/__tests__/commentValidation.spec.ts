import { enableAutoUnmount, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import DiscussionCommentForm from '@/components/community/DiscussionCommentForm.vue'
import CommentForm from '../CommentForm.vue'

const { addComment } = vi.hoisted(() => ({ addComment: vi.fn() }))

vi.mock('vue-router', () => ({ useRoute: () => ({}), useRouter: () => ({}) }))
vi.mock('@/composables/useUserAvatar', () => ({ useUserAvatar: () => ({ avatarUrl: null }) }))
vi.mock('@/utils/app-update/updateBlockers', () => ({ useUpdateBlocker: vi.fn() }))
vi.mock('@/stores', () => ({
  useAuthStore: () => ({
    user: ref({ id: 'reader', username: 'Alice' }),
    isAuthenticated: ref(true),
  }),
  useCommentsStore: () => ({ addComment }),
  useToastStore: () => ({ error: vi.fn(), success: vi.fn() }),
}))
vi.mock('@/api', () => ({ discussionService: { addComment }, ApiError: Error }))
vi.mock('@/api/commentService', () => ({ commentService: {} }))

enableAutoUnmount(afterEach)
afterEach(() => vi.clearAllMocks())

function mountComposer(kind: string) {
  const global = {
    plugins: [createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false })],
    stubs: { AnimatedIcon: true, Avatar: true, SketchDropUploader: true, DraftLeaveGuard: true },
  }
  return kind === 'post'
    ? mount(CommentForm, { props: { postId: 'post' }, global })
    : mount(DiscussionCommentForm, { props: { discussionId: 'discussion' }, global })
}

describe.each(['post', 'discussion'])('%s comment validation', (kind) => {
  it('keeps an overlong toolbar edit but prevents submission until the count is back in range', async () => {
    const wrapper = mountComposer(kind)
    const editor = wrapper.get('textarea')
    const submit = wrapper.get<HTMLButtonElement>('button[type="submit"]')
    const draft = 'ab'.repeat(999)
    await editor.setValue(draft)
    editor.element.setSelectionRange(draft.length, draft.length)
    await wrapper.get('[aria-label="comment.toolbar.emoji"]').trigger('click')

    expect(editor.element.value).toBe(draft + ' ✨ ')
    expect(submit.element.disabled).toBe(true)
    await wrapper.get('form').trigger('submit')
    expect(addComment).not.toHaveBeenCalled()
    const error = wrapper.get('[role="alert"]')
    expect(error.text()).toBe('comment.validation.tooLong')
    expect(editor.attributes('aria-invalid')).toBe('true')
    expect(editor.attributes('aria-describedby')).toBe(error.attributes('id'))

    await editor.setValue(draft + ' ✨')
    expect(submit.element.disabled).toBe(false)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(editor.attributes('aria-invalid')).toBeUndefined()
    expect(editor.attributes('aria-describedby')).toBeUndefined()
  })

  it('explains rejected content without showing an error for an empty draft', async () => {
    const wrapper = mountComposer(kind)
    const editor = wrapper.get('textarea')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    await editor.setValue('x'.repeat(11))
    expect(wrapper.get('[role="alert"]').text()).toBe('comment.validation.spam')
    await editor.setValue('  ')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(true)
  })
})
