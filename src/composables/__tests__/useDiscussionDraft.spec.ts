import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  decodeDiscussionDraft,
  useDiscussionDraft,
  type DiscussionDraft,
} from '../useDiscussionDraft'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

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
  it.each(['question', 'sharing', 'feedback'] as const)(
    'restores a category-only %s draft after pagehide',
    (category) => {
      const first = setup()
      first.fields.category.value = category
      window.dispatchEvent(new Event('pagehide'))

      const reopened = setup()
      expect(reopened.fields.category.value).toBe(category)
      expect(reopened.draft.hasDraft.value).toBe(true)
      expect(reopened.draft.status.value).toBe('saved')
    }
  )
  it('removes a category-only draft when its category returns to the default', () => {
    const state = setup()
    state.fields.category.value = 'question'
    vi.advanceTimersByTime(350)
    expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).not.toBeNull()

    state.fields.category.value = 'general'
    window.dispatchEvent(new Event('pagehide'))
    expect(state.draft.hasDraft.value).toBe(false)
    expect(state.draft.status.value).toBe('idle')
    expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBeNull()
    expect(setup().fields.category.value).toBe('general')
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
  it('saves the final edit when the page becomes hidden before the debounce', () => {
    const state = setup()
    state.fields.content.value = 'Final edit before switching apps'
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')

    document.dispatchEvent(new Event('visibilitychange'))

    expect(state.draft.status.value).toBe('saved')
    expect(setup().fields.content.value).toBe('Final edit before switching apps')
  })
  it('keeps the debounce when the page becomes visible', () => {
    const state = setup()
    state.fields.content.value = 'Still editing'
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')

    document.dispatchEvent(new Event('visibilitychange'))

    expect(state.draft.status.value).toBe('pending')
    expect(setup().fields.content.value).toBe('')
    vi.advanceTimersByTime(350)
    expect(setup().fields.content.value).toBe('Still editing')
  })
  it('does not retry a failed save on visibility changes after unmounting', () => {
    const state = setup()
    state.fields.content.value = 'Unsaved before unmount'
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    mounted.pop()?.unmount()
    expect(state.draft.status.value).toBe('failed')
    write.mockClear()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')

    document.dispatchEvent(new Event('visibilitychange'))

    expect(write).not.toHaveBeenCalled()
  })
  it('keeps drafts isolated when the account changes', async () => {
    transitionAuthSessionScope('alice')
    const state = setup()
    state.fields.title.value = 'Alice draft'
    state.owner.value = 'bob'
    expect(state.fields.title.value).toBe('')
    state.fields.title.value = 'Bob draft'
    state.owner.value = 'alice'
    expect(state.fields.title.value).toBe('Alice draft')
    resetPrivateSessionState()
    await nextTick()
    expect(state.fields.title.value).toBe('')
    expect(state.draft.canUndo.value).toBe(false)
  })
  it.each(['debounce', 'pagehide'] as const)(
    'resumes saving by %s after a same-account session is replaced',
    async (saveMode) => {
      transitionAuthSessionScope('alice')
      const state = setup()
      state.fields.title.value = 'Saved before session replacement'
      vi.advanceTimersByTime(350)

      transitionAuthSessionScope('alice')
      resetPrivateSessionState()
      expect(state.fields.title.value).toBe('')
      await nextTick()

      state.fields.title.value = 'Edited in the replacement session'
      if (saveMode === 'debounce') vi.advanceTimersByTime(350)
      else window.dispatchEvent(new Event('pagehide'))

      expect(
        JSON.parse(localStorage.getItem('momichan:discussion-draft:v1:alice') ?? 'null')
      ).toMatchObject({ title: 'Edited in the replacement session' })
      expect(state.draft.status.value).toBe('saved')
    }
  )
  it.each([
    ['another account', 'bob'],
    ['logout', null],
  ] as const)('ignores a queued rebind superseded by %s', async (_label, nextPrincipalId) => {
    const state = setup()
    state.fields.title.value = 'Alice private draft'
    vi.advanceTimersByTime(350)

    transitionAuthSessionScope('alice')
    resetPrivateSessionState()
    transitionAuthSessionScope(nextPrincipalId)
    resetPrivateSessionState()
    await nextTick()

    expect(state.owner.value).toBe('alice')
    expect(state.fields.title.value).toBe('')
    expect(state.draft.hasDraft.value).toBe(false)
    expect(state.draft.canUndo.value).toBe(false)

    state.owner.value = nextPrincipalId ?? undefined
    await nextTick()
    expect(state.fields.title.value).toBe('')
    if (nextPrincipalId) {
      state.fields.title.value = 'Bob draft'
      window.dispatchEvent(new Event('pagehide'))
    }
    expect(
      JSON.parse(localStorage.getItem('momichan:discussion-draft:v1:bob') ?? 'null')?.title
    ).toBe(nextPrincipalId ? 'Bob draft' : undefined)
    expect(
      JSON.parse(localStorage.getItem('momichan:discussion-draft:v1:alice') ?? 'null')
    ).toMatchObject({ title: 'Alice private draft' })
  })
  it('does not restore a queued session after the editor unmounts', async () => {
    const state = setup()
    state.fields.title.value = 'Alice private draft'
    vi.advanceTimersByTime(350)

    transitionAuthSessionScope('alice')
    resetPrivateSessionState()
    mounted.pop()?.unmount()
    await nextTick()

    expect(state.fields.title.value).toBe('')
    expect(state.draft.hasDraft.value).toBe(false)
    expect(state.draft.canUndo.value).toBe(false)
  })
  it('does not overwrite another editor’s newer draft on pagehide', () => {
    const active = setup()
    active.fields.title.value = 'First revision'
    vi.advanceTimersByTime(350)
    const idle = setup()
    expect(idle.fields.title.value).toBe('First revision')
    active.fields.title.value = 'New revision'
    vi.advanceTimersByTime(350)
    window.dispatchEvent(new Event('pagehide'))
    expect(setup().fields.title.value).toBe('New revision')
  })
  it('preserves another editor’s saved draft after the original editor publishes', () => {
    const submitted = setup()
    submitted.fields.title.value = 'Original submission'
    vi.advanceTimersByTime(350)
    const other = setup()
    other.fields.title.value = 'Newer draft in second tab'
    vi.advanceTimersByTime(350)

    submitted.draft.discard()
    expect(submitted.draft.hasDraft.value).toBe(false)
    expect(submitted.draft.canUndo.value).toBe(false)
    expect(submitted.draft.status.value).toBe('idle')
    window.dispatchEvent(new Event('pagehide'))
    expect(setup().fields.title.value).toBe('Newer draft in second tab')
  })
  it('removes the editor’s own saved draft after publishing', () => {
    const submitted = setup()
    submitted.fields.title.value = 'Published draft'
    vi.advanceTimersByTime(350)
    submitted.draft.discard()
    expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBeNull()
    expect(setup().draft.hasDraft.value).toBe(false)
  })
  it('preserves a saved draft when an empty editor publishes unsaved input', () => {
    const submitted = setup()
    submitted.fields.title.value = 'Unsaved submission'
    const other = setup()
    other.fields.title.value = 'Saved elsewhere'
    // Save the second editor without running the first editor’s debounce.
    mounted.pop()?.unmount()
    submitted.draft.discard()
    vi.advanceTimersByTime(350)
    expect(setup().fields.title.value).toBe('Saved elsewhere')
  })
  it.each(['debounce', 'pagehide'] as const)(
    'keeps a newer draft when a pending submission saves by %s before publishing',
    (saveMode) => {
      const submitted = setup()
      submitted.fields.title.value = 'Pending submission'
      const other = setup()
      other.fields.title.value = 'Saved elsewhere'
      mounted.pop()?.unmount()

      if (saveMode === 'debounce') vi.advanceTimersByTime(350)
      else window.dispatchEvent(new Event('pagehide'))

      expect(submitted.draft.status.value).toBe('failed')
      expect(submitted.fields.title.value).toBe('Pending submission')
      window.dispatchEvent(new Event('pagehide'))
      expect(setup().fields.title.value).toBe('Saved elsewhere')

      submitted.draft.discard()
      expect(setup().fields.title.value).toBe('Saved elsewhere')
    }
  )
  it('does not resurrect a published draft on unmount while a local edit is pending', () => {
    const published = setup()
    published.fields.title.value = 'Original'
    vi.advanceTimersByTime(350)
    const editing = setup()
    editing.fields.title.value = 'Pending edit'
    published.draft.discard()

    mounted.pop()?.unmount()
    expect(editing.draft.status.value).toBe('failed')
    expect(setup().draft.hasDraft.value).toBe(false)
  })
  it('retries an unreadable draft cleanup without deleting a newer saved draft', () => {
    const submitted = setup()
    submitted.fields.title.value = 'Published draft'
    vi.advanceTimersByTime(350)
    vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
      throw new Error('read unavailable')
    })
    submitted.draft.discard()
    expect(submitted.draft.status.value).toBe('failed')
    expect(submitted.draft.hasDraft.value).toBe(false)

    const other = setup()
    other.fields.title.value = 'Saved after cleanup failed'
    vi.advanceTimersByTime(350)
    window.dispatchEvent(new Event('pagehide'))
    expect(submitted.draft.status.value).toBe('idle')
    expect(setup().fields.title.value).toBe('Saved after cleanup failed')
  })
  it('keeps a draft saved elsewhere when an untouched empty editor switches users', () => {
    const idle = setup()
    const active = setup()
    active.fields.title.value = 'Saved elsewhere'
    vi.advanceTimersByTime(350)
    idle.owner.value = 'bob'
    expect(setup().fields.title.value).toBe('Saved elsewhere')
  })
  it('does not erase an unreadable draft on session reset', () => {
    const active = setup()
    active.fields.title.value = 'Keep this draft'
    vi.advanceTimersByTime(350)
    vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
      throw new Error('read unavailable')
    })
    expect(setup().draft.status.value).toBe('failed')
    resetPrivateSessionState()
    expect(setup().fields.title.value).toBe('Keep this draft')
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
  it('retains unsaved text on write failure and retries on pagehide', () => {
    const state = setup()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('quota')
    })
    state.fields.content.value = 'Still here'
    vi.advanceTimersByTime(400)
    expect(state.draft.status.value).toBe('failed')
    expect(state.fields.content.value).toBe('Still here')
    window.dispatchEvent(new Event('pagehide'))
    expect(state.draft.status.value).toBe('saved')
    expect(setup().fields.content.value).toBe('Still here')
  })
  it.each(['save', 'discard'] as const)(
    'does not replay a failed write after another editor performs a %s',
    (action) => {
      const first = setup()
      first.fields.title.value = 'Shared draft'
      vi.advanceTimersByTime(350)
      const other = setup()
      vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
        throw new Error('quota')
      })
      first.fields.title.value = 'Unsaved edit'
      vi.advanceTimersByTime(350)
      expect(first.draft.status.value).toBe('failed')

      if (action === 'save') {
        other.fields.title.value = 'Saved elsewhere'
        vi.advanceTimersByTime(350)
      } else {
        other.draft.discard()
      }
      window.dispatchEvent(new Event('pagehide'))

      expect(first.fields.title.value).toBe('Unsaved edit')
      expect(first.draft.status.value).toBe('failed')
      expect(setup().fields.title.value).toBe(action === 'save' ? 'Saved elsewhere' : '')

      first.fields.title.value = 'Edited again'
      vi.advanceTimersByTime(350)
      expect(first.draft.status.value).toBe('saved')
      expect(setup().fields.title.value).toBe('Edited again')
    }
  )

  it('keeps the last recoverable draft when the serialized edit exceeds the read limit', () => {
    const state = setup()
    state.fields.content.value = 'Saved before the oversized edit'
    vi.advanceTimersByTime(350)
    state.fields.content.value = 'x'.repeat(60000)
    vi.advanceTimersByTime(350)
    expect(state.draft.status.value).toBe('failed')
    expect(state.fields.content.value).toHaveLength(60000)
    expect(setup().fields.content.value).toBe('Saved before the oversized edit')
    state.fields.content.value = 'Shortened again'
    vi.advanceTimersByTime(350)
    expect(state.draft.status.value).toBe('saved')
    expect(setup().fields.content.value).toBe('Shortened again')
  })
  it('saves only the reference fields needed to restore a discussion', () => {
    const state = setup()
    const reference = { id: 'post-1', title: 'Post title' }
    state.fields.content.value = 'Draft with a reference'
    state.fields.selectedPosts.value = [
      { ...reference, thumbnail_url: 'x'.repeat(60000), author_name: 'Author' },
    ]
    vi.advanceTimersByTime(350)
    expect(state.draft.status.value).toBe('saved')
    expect(setup().fields.selectedPosts.value).toEqual([reference])
    expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).not.toContain(
      'thumbnail_url'
    )
  })
  it.each(['debounce', 'unmount'] as const)(
    'restores every selected post reference after saving by %s',
    (saveMode) => {
      const state = setup()
      const references = Array.from({ length: 6 }, (_, index) => ({
        id: `post-${index + 1}`,
        title: `Referenced post ${index + 1}`,
      }))
      const content = references.map(({ title }) => `@${title}`).join(' ')
      state.fields.content.value = content
      state.fields.selectedPosts.value = references
      if (saveMode === 'debounce') vi.advanceTimersByTime(350)
      expect(state.draft.status.value).toBe(saveMode === 'debounce' ? 'saved' : 'pending')
      mounted.pop()?.unmount()
      expect(state.draft.status.value).toBe('saved')
      expect(
        JSON.parse(localStorage.getItem('momichan:discussion-draft:v1:alice') ?? 'null')
      ).toMatchObject({ content, selectedPosts: references })

      const reopened = setup()
      expect(reopened.fields.content.value).toBe(content)
      expect(reopened.fields.selectedPosts.value).toEqual(references)
      expect(reopened.draft.status.value).toBe('saved')
    }
  )
  it('ignores malformed, expired, and oversized records', () => {
    expect(decodeDiscussionDraft('{')).toBeNull()
    expect(decodeDiscussionDraft('x'.repeat(60001))).toBeNull()
    expect(
      decodeDiscussionDraft(
        JSON.stringify({ version: 1, savedAt: 1, title: 'old', content: 'old' })
      )
    ).toBeNull()
  })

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
  it('preserves another editor’s saved draft when an unchanged instance discards', () => {
    const previous = setup()
    const current = setup()
    current.fields.title.value = 'Saved in another instance'
    vi.advanceTimersByTime(350)

    const saved = localStorage.getItem('momichan:discussion-draft:v1:alice')
    previous.draft.discard()

    expect(localStorage.getItem('momichan:discussion-draft:v1:alice')).toBe(saved)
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
})
