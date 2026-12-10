import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { lockBodyScroll, unlockBodyScroll } from '@/utils/bodyScrollLock'

import { usePostDetailTextModal } from '../usePostDetailTextModal'

vi.mock('@/utils/bodyScrollLock', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/bodyScrollLock')>()
  return {
    ...actual,
    lockBodyScroll: vi.fn(actual.lockBodyScroll),
    unlockBodyScroll: vi.fn(actual.unlockBodyScroll),
  }
})

function createTextModalSubject(description = 'x'.repeat(281)) {
  const scope = effectScope()
  const detailDescription = ref(description)
  const panel = document.createElement('div')
  panel.tabIndex = -1
  document.body.appendChild(panel)
  const textModalPanelRef = ref<HTMLElement | null>(panel)
  const trigger = document.createElement('button')
  document.body.appendChild(trigger)
  trigger.focus()

  const modal = scope.run(() =>
    usePostDetailTextModal({
      detailDescription,
      textModalPanelRef,
    })
  )

  if (!modal) throw new Error('failed to create post detail text modal subject')

  return {
    detailDescription,
    modal,
    panel,
    scope,
    trigger,
  }
}

describe('usePostDetailTextModal', () => {
  let subjects: ReturnType<typeof createTextModalSubject>[] = []

  beforeEach(() => {
    document.body.innerHTML = ''
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    vi.mocked(lockBodyScroll).mockClear()
    vi.mocked(unlockBodyScroll).mockClear()
  })

  afterEach(async () => {
    subjects.forEach(({ modal }) => modal.releaseTextModalBindings())
    await nextTick()
    await nextTick()
    subjects.forEach(({ scope }) => scope.stop())
    subjects = []
    // Drain test-owned locks even when a failed ownership assertion leaves one held.
    for (
      let remainingLocks = vi.mocked(lockBodyScroll).mock.calls.length;
      remainingLocks > 0;
      remainingLocks -= 1
    ) {
      unlockBodyScroll()
    }
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('keeps the read-full-text affordance aligned with description length', () => {
    const subject = createTextModalSubject('short copy')
    subjects.push(subject)

    expect(subject.modal.shouldShowReadFullText.value).toBe(false)

    subject.detailDescription.value = 'x'.repeat(281)

    expect(subject.modal.shouldShowReadFullText.value).toBe(true)
  })

  it('does not open without text content', () => {
    const subject = createTextModalSubject('')
    subjects.push(subject)

    subject.modal.openTextModal()

    expect(subject.modal.isTextModalOpen.value).toBe(false)
    expect(lockBodyScroll).not.toHaveBeenCalled()
  })

  it('preserves another scroll lock when created and released while closed', async () => {
    lockBodyScroll()
    const subject = createTextModalSubject()
    subjects.push(subject)

    expect(subject.modal.isTextModalOpen.value).toBe(false)
    expect(unlockBodyScroll).not.toHaveBeenCalled()
    expect(document.body.style.position).toBe('fixed')

    subject.modal.closeTextModal()
    subject.modal.releaseTextModalBindings()
    await nextTick()
    await nextTick()

    expect(unlockBodyScroll).not.toHaveBeenCalled()
    expect(document.documentElement.style.overflow).toBe('hidden')

    unlockBodyScroll()
    expect(document.body.style.position).toBe('')
  })

  it('locks scroll, focuses the panel, and closes on Escape', async () => {
    const subject = createTextModalSubject()
    subjects.push(subject)

    subject.modal.openTextModal()
    await nextTick()
    await nextTick()

    expect(subject.modal.isTextModalOpen.value).toBe(true)
    expect(lockBodyScroll).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(subject.panel)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    await nextTick()

    expect(subject.modal.isTextModalOpen.value).toBe(false)
    expect(unlockBodyScroll).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(subject.trigger)
  })

  it('acquires bindings once when an open modal is resumed repeatedly', async () => {
    const subject = createTextModalSubject()
    subjects.push(subject)
    const addEventListener = vi.spyOn(window, 'addEventListener')

    subject.modal.openTextModal()
    await nextTick()
    await nextTick()

    subject.modal.resumeTextModalBindings()
    subject.modal.resumeTextModalBindings()
    subject.modal.openTextModal()

    expect(lockBodyScroll).toHaveBeenCalledTimes(1)
    expect(addEventListener.mock.calls.filter(([type]) => type === 'keydown')).toHaveLength(1)

    subject.modal.closeTextModal()
    await nextTick()
    await nextTick()

    expect(unlockBodyScroll).toHaveBeenCalledTimes(1)
    expect(document.body.style.position).toBe('')
  })

  it('releases its own lock once across lifecycle release and the close watcher', async () => {
    const subject = createTextModalSubject()
    subjects.push(subject)
    lockBodyScroll()

    subject.modal.openTextModal()
    await nextTick()
    await nextTick()

    expect(lockBodyScroll).toHaveBeenCalledTimes(2)

    subject.modal.releaseTextModalBindings()
    await nextTick()
    await nextTick()
    subject.modal.releaseTextModalBindings()

    expect(subject.modal.isTextModalOpen.value).toBe(false)
    expect(unlockBodyScroll).toHaveBeenCalledTimes(1)
    expect(document.body.style.position).toBe('fixed')
    expect(document.documentElement.style.overflow).toBe('hidden')
    expect(document.activeElement).toBe(subject.trigger)

    unlockBodyScroll()
    expect(document.body.style.position).toBe('')
  })
})
