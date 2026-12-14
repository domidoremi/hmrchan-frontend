import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  decodeDiscussionDraft,
  useDiscussionDraft,
  type DiscussionDraft,
} from '../useDiscussionDraft'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { resetPrivateSessionState } from '@/services/privateSessionState'

const mounted: Array<ReturnType<typeof mount>> = []
function setup(owner = ref<string | undefined>('alice'), keepAlive = false) {
  const fields = {
    title: ref(''),
    content: ref(''),
    tagInput: ref(''),
    tags: ref<string[]>([]),
    selectedPosts: ref<DiscussionDraft['selectedPosts']>([]),
    category: ref<DiscussionDraft['category']>('general'),
  }
  let draft!: ReturnType<typeof useDiscussionDraft>
  const active = ref(true)
  const component = defineComponent({
    setup() {
      draft = useDiscussionDraft(() => owner.value, fields)
      return () => null
    },
  })
  const wrapper = mount(
    keepAlive
      ? defineComponent({
          setup: () => () =>
            h(KeepAlive, null, { default: () => (active.value ? h(component) : null) }),
        })
      : component
  )
  mounted.push(wrapper)
  return {
    fields,
    owner,
    wrapper,
    active,
    get draft() {
      return draft
    },
  }
}
beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
})
afterEach(() => {
  mounted.splice(0).forEach((wrapper) => wrapper.unmount())
  transitionAuthSessionScope(null)
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('discussion drafts', () => {
  it.each(['empty', 'saved'] as const)(
    'preserves a newer saved draft when an unchanged %s instance unmounts',
    (initialState) => {
      const previous = setup()
      if (initialState === 'saved') {
        previous.fields.title.value = 'Previous saved draft'
        vi.advanceTimersByTime(350)
      }
      const current = setup()
      current.fields.title.value = 'Newer draft from another instance'
      vi.advanceTimersByTime(350)
      const saved = localStorage.getItem('momichan:discussion-draft:v1:alice')
      expect(decodeDiscussionDraft(saved)?.title).toBe('Newer draft from another instance')

      previous.wrapper.unmount()

      expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBe(saved)
    }
  )
  it('saves the final unsaved edit when the instance unmounts before the debounce', () => {
    const state = setup()
    state.fields.title.value = 'Last edit'
    state.fields.content.value = 'Written immediately before closing.'

    state.wrapper.unmount()

    expect(
      decodeDiscussionDraft(localStorage.getItem('momichan:discussion-draft:v1:alice'))
    ).toMatchObject({
      title: 'Last edit',
      content: 'Written immediately before closing.',
    })
  })
  it.each(['pagehide', 'account change', 'session reset'] as const)(
    'preserves a newer saved draft during %s after the old instance restores its owner',
    (event) => {
      const previous = setup()
      previous.fields.title.value = 'Previous saved draft'
      previous.fields.tags.value.push('old')
      vi.advanceTimersByTime(350)
      previous.owner.value = 'bob'
      previous.owner.value = 'alice'
      expect(previous.fields.title.value).toBe('Previous saved draft')

      const current = setup()
      current.fields.title.value = 'Newer saved draft'
      vi.advanceTimersByTime(350)
      current.wrapper.unmount()
      const saved = localStorage.getItem('momichan:discussion-draft:v1:alice')

      if (event === 'pagehide') window.dispatchEvent(new Event('pagehide'))
      else if (event === 'account change') previous.owner.value = 'bob'
      else resetPrivateSessionState()
      vi.advanceTimersByTime(400)

      expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBe(saved)
    }
  )
  it('does not overwrite a newer saved draft when a cached instance deactivates', async () => {
    const previous = setup(ref<string | undefined>('alice'), true)
    previous.fields.title.value = 'Previous saved draft'
    vi.advanceTimersByTime(350)
    const current = setup()
    current.fields.title.value = 'Newer saved draft'
    vi.advanceTimersByTime(350)
    current.wrapper.unmount()
    const saved = localStorage.getItem('momichan:discussion-draft:v1:alice')

    previous.active.value = false
    await nextTick()

    expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBe(saved)
  })
  it('saves a pending edit when a cached instance deactivates', async () => {
    const state = setup(ref<string | undefined>('alice'), true)
    state.fields.content.value = 'Written immediately before leaving.'

    state.active.value = false
    await nextTick()

    expect(
      decodeDiscussionDraft(localStorage.getItem('momichan:discussion-draft:v1:alice'))?.content
    ).toBe('Written immediately before leaving.')
  })
  it('saves the final edit on pagehide and restores all form fields', () => {
    const first = setup()
    first.fields.title.value = 'Title'
    first.fields.content.value = 'A draft with enough content.'
    first.fields.tags.value = ['live']
    first.fields.category.value = 'sharing'
    first.fields.selectedPosts.value = [{ id: 'post-1', title: 'Referenced item' }]
    window.dispatchEvent(new Event('pagehide'))
    expect(first.draft.status.value).toBe('saved')
    const second = setup()
    expect(second.fields.title.value).toBe('Title')
    expect(second.fields.tags.value).toEqual(['live'])
    expect(second.fields.category.value).toBe('sharing')
    expect(second.fields.selectedPosts.value[0]?.id).toBe('post-1')
  })
  it('keeps drafts isolated when the account changes', () => {
    const state = setup()
    state.fields.title.value = 'Alice draft'
    state.owner.value = 'bob'
    expect(state.fields.title.value).toBe('')
    state.fields.title.value = 'Bob draft'
    state.owner.value = 'alice'
    expect(state.fields.title.value).toBe('Alice draft')
    resetPrivateSessionState()
    expect(state.fields.title.value).toBe('')
    expect(state.draft.canUndo.value).toBe(false)
  })
  it.each(['bob', null])('detaches the old draft before the store switches to %s', (next) => {
    transitionAuthSessionScope('alice')
    const state = setup()
    state.fields.title.value = 'Alice draft'

    transitionAuthSessionScope(next)
    resetPrivateSessionState()
    expect(state.fields.title.value).toBe('')
    state.fields.title.value = 'Edit during transition'
    state.owner.value = next ?? undefined
    vi.advanceTimersByTime(350)

    expect(state.fields.title.value).toBe('')
    expect(
      decodeDiscussionDraft(localStorage.getItem('momichan:discussion-draft:v1:alice'))?.title
    ).toBe('Alice draft')
    expect(localStorage.getItem('momichan:discussion-draft:v1:bob')).toBeNull()
  })
  it('keeps the current draft editable when the same account renews its session', () => {
    transitionAuthSessionScope('alice')
    const state = setup()
    state.fields.title.value = 'In progress'

    transitionAuthSessionScope('alice')
    resetPrivateSessionState()

    expect(state.fields.title.value).toBe('In progress')
    expect(state.draft.status.value).toBe('saved')
    state.fields.content.value = 'Next edit'
    vi.advanceTimersByTime(350)
    expect(
      decodeDiscussionDraft(localStorage.getItem('momichan:discussion-draft:v1:alice'))
    ).toMatchObject({ title: 'In progress', content: 'Next edit' })
  })
  it('clears and restores reactive arrays without cloning errors', () => {
    const state = setup()
    state.fields.title.value = 'Draft'
    state.fields.tags.value.push('tour')
    state.draft.clear()
    expect(state.draft.hasDraft.value).toBe(false)
    expect(state.draft.canUndo.value).toBe(true)
    state.draft.restore()
    expect(state.fields.tags.value).toEqual(['tour'])
    expect(state.draft.status.value).toBe('saved')
    state.draft.discard()
    expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBeNull()
    expect(state.draft.canUndo.value).toBe(false)
  })
  it('does not overwrite new input with an earlier cleared draft', () => {
    const state = setup()
    state.fields.title.value = 'First'
    state.draft.clear()
    state.fields.title.value = 'New'
    state.draft.restore()
    expect(state.fields.title.value).toBe('New')
  })
  it('lets an unchanged instance explicitly discard the saved draft', () => {
    const previous = setup()
    const current = setup()
    current.fields.title.value = 'Saved in another instance'
    vi.advanceTimersByTime(350)

    previous.draft.discard()

    expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBeNull()
  })
  it('reports storage failure while retaining the unsaved text for a later retry', () => {
    const state = setup()
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    state.fields.content.value = 'Still here'
    vi.advanceTimersByTime(400)
    expect(state.draft.status.value).toBe('failed')
    expect(state.fields.content.value).toBe('Still here')

    write.mockRestore()
    window.dispatchEvent(new Event('pagehide'))

    expect(state.draft.status.value).toBe('saved')
    expect(
      decodeDiscussionDraft(localStorage.getItem('momichan:discussion-draft:v1:alice'))?.content
    ).toBe('Still here')
  })
  it('ignores malformed, expired, and oversized records', () => {
    expect(decodeDiscussionDraft('{')).toBeNull()
    expect(decodeDiscussionDraft('x'.repeat(60001))).toBeNull()
    expect(
      decodeDiscussionDraft(
        JSON.stringify({ version: 1, savedAt: 1, title: 'old', content: 'old' })
      )
    ).toBeNull()
  })
})
