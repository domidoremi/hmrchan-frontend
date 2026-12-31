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
function finishPublication(draft: ReturnType<typeof useDiscussionDraft>) {
  const submission = draft.beginSubmission()
  if (!submission) throw new Error('Expected a discussion submission to start')
  expect(submission.isActive()).toBe(true)
  expect(draft.isSubmitting.value).toBe(true)
  expect(submission.finish(true)).toBe(true)
  expect(draft.isSubmitting.value).toBe(false)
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
  it.each([false, true])(
    'preserves a retyped draft saved in the same millisecond (reopened=%s)',
    (reopened) => {
      vi.spyOn(Date, 'now').mockReturnValue(Date.now())
      const original = setup()
      original.fields.title.value = 'Same title'
      original.fields.content.value = 'Same content'
      const submission = original.draft.beginSubmission()
      expect(submission).toBeDefined()
      const current = reopened ? setup() : original
      current.fields.title.value = ''
      current.fields.title.value = 'Same title'
      window.dispatchEvent(new Event('pagehide'))

      expect(submission?.finish(true)).toBe(true)

      expect(current.fields.title.value).toBe('Same title')
      expect(current.draft.status.value).toBe('saved')
      current.wrapper.unmount()
      expect(setup().fields.title.value).toBe('Same title')
    }
  )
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
  it('does not restore a published draft on pagehide and allows a later edit to save', () => {
    const publisher = setup()
    publisher.fields.title.value = 'About to publish'
    vi.advanceTimersByTime(350)
    const editor = setup()
    editor.fields.title.value = 'Pending change'
    finishPublication(publisher.draft)
    const key = 'momichan:discussion-draft:v1:alice'
    expect(localStorage.getItem(key)).toBeNull()

    window.dispatchEvent(new Event('pagehide'))
    vi.advanceTimersByTime(350)
    expect(editor.draft.status.value).toBe('failed')
    expect(editor.fields.title.value).toBe('Pending change')
    expect(localStorage.getItem(key)).toBeNull()

    editor.fields.title.value = 'Fresh edit'
    vi.advanceTimersByTime(350)
    expect(editor.draft.status.value).toBe('saved')
    expect(decodeDiscussionDraft(localStorage.getItem(key))?.title).toBe('Fresh edit')
  })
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
  it.each(['pending', 'confirmed'] as const)(
    'restores the rest of a saved draft after an oversized %s tag',
    (tagState) => {
      const first = setup()
      first.fields.title.value = 'A title worth keeping'
      first.fields.content.value = 'The discussion body must survive reopening.'
      const tag = 'x'.repeat(100000)
      if (tagState === 'pending') first.fields.tagInput.value = tag
      else first.fields.tags.value = [tag]

      vi.advanceTimersByTime(350)

      expect(first.draft.status.value).toBe('saved')
      const second = setup()
      expect(second.fields.title.value).toBe('A title worth keeping')
      expect(second.fields.content.value).toBe('The discussion body must survive reopening.')
      expect(second.fields.tagInput.value).toBe(tagState === 'pending' ? tag.slice(0, 200) : '')
      expect(second.fields.tags.value).toEqual(tagState === 'confirmed' ? [tag.slice(0, 100)] : [])
    }
  )
  it('restores supported field lengths when JSON escaping expands the saved record', () => {
    const first = setup()
    const escaped = '\u0001'
    first.fields.title.value = escaped.repeat(200)
    first.fields.content.value = escaped.repeat(10000)
    first.fields.tagInput.value = escaped.repeat(200)
    first.fields.tags.value = Array.from({ length: 5 }, () => escaped.repeat(100))
    first.fields.selectedPosts.value = Array.from({ length: 5 }, () => ({
      id: escaped.repeat(100),
      title: escaped.repeat(200),
    }))
    first.fields.category.value = 'sharing'

    vi.advanceTimersByTime(350)

    expect(first.draft.status.value).toBe('saved')
    const second = setup()
    for (const field of Object.keys(first.fields) as Array<keyof DiscussionDraft>) {
      expect(second.fields[field].value).toEqual(first.fields[field].value)
    }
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
  it('detaches and safely restores the editable draft when the same account renews its session', async () => {
    transitionAuthSessionScope('alice')
    const state = setup()
    state.fields.title.value = 'In progress'

    transitionAuthSessionScope('alice')
    resetPrivateSessionState()

    expect(state.fields.title.value).toBe('')
    expect(state.draft.status.value).toBe('idle')
    await nextTick()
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
  it('preserves another editor’s newer saved draft when an unchanged instance discards', () => {
    const previous = setup()
    const current = setup()
    current.fields.title.value = 'Saved in another instance'
    vi.advanceTimersByTime(350)

    previous.draft.discard()

    expect(
      decodeDiscussionDraft(localStorage.getItem('momichan:discussion-draft:v1:alice'))?.title
    ).toBe('Saved in another instance')
    expect(previous.fields.title.value).toBe('')
    expect(previous.draft.canUndo.value).toBe(false)
  })
  it.each(['pending', 'saved'] as const)(
    'removes its own published %s draft without saving it again on pagehide',
    (stateBeforePublish) => {
      const state = setup()
      state.fields.title.value = 'Published title'
      state.fields.content.value = 'Published content'
      if (stateBeforePublish === 'saved') vi.advanceTimersByTime(350)

      finishPublication(state.draft)
      vi.advanceTimersByTime(400)
      window.dispatchEvent(new Event('pagehide'))

      expect(state.fields.title.value).toBe('')
      expect(state.fields.content.value).toBe('')
      expect(state.draft.canUndo.value).toBe(false)
      expect(state.draft.status.value).toBe('idle')
      expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBeNull()
    }
  )
  it.each(['empty', 'saved'] as const)(
    'preserves another draft after repeated publishing from a previously %s instance',
    (initialState) => {
      const previous = setup()
      if (initialState === 'saved') {
        previous.fields.title.value = 'Original draft'
        vi.advanceTimersByTime(350)
      }
      const current = setup()
      current.fields.title.value = 'Newer draft in another editor'
      vi.advanceTimersByTime(350)
      const saved = localStorage.getItem('momichan:discussion-draft:v1:alice')

      finishPublication(previous.draft)
      expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBe(saved)
      previous.fields.title.value = 'Another quickly published title'
      finishPublication(previous.draft)
      vi.advanceTimersByTime(400)
      window.dispatchEvent(new Event('pagehide'))
      previous.wrapper.unmount()

      expect(previous.fields.title.value).toBe('')
      expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBe(saved)
    }
  )
  it.each([
    ['getItem', false],
    ['getItem', true],
    ['removeItem', false],
    ['removeItem', true],
  ] as const)(
    'retries published cleanup after %s fails while another editor updated: %s',
    (operation, replaced) => {
      const state = setup()
      state.fields.title.value = 'Published draft'
      vi.advanceTimersByTime(350)
      vi.spyOn(Storage.prototype, operation).mockImplementationOnce(() => {
        throw new Error('Storage unavailable')
      })

      finishPublication(state.draft)

      expect(state.draft.status.value).toBe('failed')
      expect(state.fields.title.value).toBe('')
      if (replaced) {
        const current = setup()
        current.fields.title.value = 'Newer draft during storage failure'
        vi.advanceTimersByTime(350)
      }
      const saved = localStorage.getItem('momichan:discussion-draft:v1:alice')
      window.dispatchEvent(new Event('pagehide'))

      expect(state.draft.status.value).toBe('idle')
      expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBe(
        replaced ? saved : null
      )
    }
  )
  it('preserves saved data when the initial read failed before publishing', () => {
    const current = setup()
    current.fields.title.value = 'Saved in another editor'
    vi.advanceTimersByTime(350)
    const saved = localStorage.getItem('momichan:discussion-draft:v1:alice')
    vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
      throw new Error('Storage unavailable')
    })
    const state = setup()
    expect(state.draft.status.value).toBe('failed')
    state.fields.title.value = 'Quickly published without autosaving'

    finishPublication(state.draft)
    vi.advanceTimersByTime(400)
    window.dispatchEvent(new Event('pagehide'))
    state.wrapper.unmount()

    expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBe(saved)
  })
  it.each(['account change', 'session reset'] as const)(
    'stops retrying failed published cleanup after %s',
    (event) => {
      transitionAuthSessionScope('alice')
      const state = setup()
      state.fields.title.value = 'Published Alice draft'
      vi.advanceTimersByTime(350)
      const aliceDraft = localStorage.getItem('momichan:discussion-draft:v1:alice')
      const bob = setup(ref<string | undefined>('bob'))
      bob.fields.title.value = 'Bob draft'
      vi.advanceTimersByTime(350)
      const bobDraft = localStorage.getItem('momichan:discussion-draft:v1:bob')
      const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new Error('Storage unavailable')
      })
      finishPublication(state.draft)
      expect(state.draft.status.value).toBe('failed')

      if (event === 'account change') state.owner.value = 'bob'
      else {
        transitionAuthSessionScope('bob')
        resetPrivateSessionState()
      }
      remove.mockRestore()
      window.dispatchEvent(new Event('pagehide'))

      expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBe(aliceDraft)
      expect(localStorage.getItem('momichan:discussion-draft:v1:bob')).toBe(bobDraft)
    }
  )
  it('does not replace an unseen draft when storage recovers after editing starts', () => {
    const editor = setup()
    const other = setup()
    other.fields.title.value = 'Saved elsewhere'
    other.wrapper.unmount()
    const key = 'momichan:discussion-draft:v1:alice'
    const saved = localStorage.getItem(key)
    expect(decodeDiscussionDraft(saved)?.title).toBe('Saved elsewhere')
    vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
      throw new Error('Storage unavailable')
    })

    editor.fields.content.value = 'Still editing'
    vi.advanceTimersByTime(350)
    expect(editor.draft.status.value).toBe('failed')
    editor.wrapper.unmount()
    expect(localStorage.getItem(key)).toBe(saved)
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
  it('restores all selected post references after saving more than five', () => {
    const state = setup()
    const references = Array.from({ length: 6 }, (_, index) => ({
      id: `post-${index + 1}`,
      title: `Referenced post ${index + 1}`,
    }))
    state.fields.selectedPosts.value = references
    vi.advanceTimersByTime(350)
    expect(state.draft.status.value).toBe('saved')
    mounted.pop()?.unmount()

    const reopened = setup()
    expect(reopened.fields.selectedPosts.value).toEqual(references)
    expect(reopened.draft.status.value).toBe('saved')
  })
  it('ignores malformed, expired, and oversized records', () => {
    expect(decodeDiscussionDraft('{')).toBeNull()
    expect(
      decodeDiscussionDraft(
        JSON.stringify({
          version: 1,
          savedAt: Date.now(),
          title: 'Draft',
          content: 'x'.repeat(80001),
        })
      )
    ).toBeNull()
    expect(
      decodeDiscussionDraft(
        JSON.stringify({ version: 1, savedAt: 1, title: 'old', content: 'old' })
      )
    ).toBeNull()
  })
})
