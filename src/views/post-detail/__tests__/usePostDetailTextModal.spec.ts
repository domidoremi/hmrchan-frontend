import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'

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
  const detailDescription = ref(description)
  const panel = document.createElement('div')
  panel.className = 'post-text-panel'
  panel.tabIndex = -1
  const closeButton = document.createElement('button')
  closeButton.textContent = 'Close'
  panel.appendChild(closeButton)
  document.body.appendChild(panel)
  const textModalPanelRef = ref<HTMLElement | null>(panel)
  const trigger = document.createElement('button')
  document.body.appendChild(trigger)
  trigger.focus()

  let modal: ReturnType<typeof usePostDetailTextModal> | undefined
  const wrapper = mount(
    defineComponent({
      setup() {
        modal = usePostDetailTextModal({ detailDescription, textModalPanelRef })
        return () => null
      },
    })
  )

  if (!modal) throw new Error('failed to create post detail text modal subject')

  return {
    closeButton,
    detailDescription,
    modal,
    panel,
    wrapper,
    trigger,
  }
}

async function flushFrame() {
  await nextTick()
  await vi.advanceTimersByTimeAsync(16)
  await nextTick()
}

describe('usePostDetailTextModal', () => {
  let subjects: ReturnType<typeof createTextModalSubject>[] = []

  beforeEach(() => {
    document.body.innerHTML = ''
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      window.setTimeout(() => callback(performance.now()), 16)
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.isConnected ? this.parentElement : null
    })
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    vi.mocked(lockBodyScroll).mockClear()
    vi.mocked(unlockBodyScroll).mockClear()
  })

  afterEach(async () => {
    subjects.forEach(({ modal }) => modal.releaseTextModalBindings())
    await flushFrame()
    subjects.forEach(({ wrapper }) => wrapper.unmount())
    await flushFrame()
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
    vi.unstubAllGlobals()
    vi.useRealTimers()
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
    await flushFrame()

    expect(subject.modal.isTextModalOpen.value).toBe(true)
    expect(lockBodyScroll).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(subject.panel)

    subject.panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushFrame()

    expect(subject.modal.isTextModalOpen.value).toBe(false)
    expect(unlockBodyScroll).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(subject.trigger)
  })

  it('acquires bindings once when an open modal is resumed repeatedly', async () => {
    const subject = createTextModalSubject()
    subjects.push(subject)

    subject.modal.openTextModal()
    await nextTick()
    await nextTick()

    subject.modal.resumeTextModalBindings()
    subject.modal.resumeTextModalBindings()
    subject.modal.openTextModal()

    expect(lockBodyScroll).toHaveBeenCalledTimes(1)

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
    await flushFrame()
    subject.modal.releaseTextModalBindings()

    expect(subject.modal.isTextModalOpen.value).toBe(false)
    expect(unlockBodyScroll).toHaveBeenCalledTimes(1)
    expect(document.body.style.position).toBe('fixed')
    expect(document.documentElement.style.overflow).toBe('hidden')
    expect(document.activeElement).toBe(subject.trigger)

    unlockBodyScroll()
    expect(document.body.style.position).toBe('')
  })

  it.each([false, true])('keeps Tab within the text panel (backward: %s)', async (shiftKey) => {
    const subject = createTextModalSubject()
    subjects.push(subject)
    subject.modal.openTextModal()
    await flushFrame()

    for (const target of [subject.panel, subject.closeButton]) {
      target.focus()
      const event = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey,
        bubbles: true,
        cancelable: true,
      })
      target.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(subject.closeButton)
      expect(subject.modal.isTextModalOpen.value).toBe(true)
    }
  })

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    'leaves composing Escape to the input method (%j)',
    async (eventInit) => {
      const subject = createTextModalSubject()
      subjects.push(subject)
      subject.modal.openTextModal()
      await flushFrame()

      const event = new KeyboardEvent('keydown', {
        ...eventInit,
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      })
      subject.panel.dispatchEvent(event)
      await flushFrame()

      expect(event.defaultPrevented).toBe(false)
      expect(subject.modal.isTextModalOpen.value).toBe(true)
    }
  )

  it('keeps focus in an upper modal when the text panel is released first', async () => {
    const lower = createTextModalSubject()
    subjects.push(lower)
    lower.modal.openTextModal()
    await flushFrame()
    const upper = createTextModalSubject()
    subjects.push(upper)
    lower.panel.appendChild(upper.trigger)
    upper.trigger.focus()
    upper.modal.openTextModal()
    await flushFrame()

    lower.modal.releaseTextModalBindings()
    await flushFrame()

    expect(lower.modal.isTextModalOpen.value).toBe(false)
    expect(upper.modal.isTextModalOpen.value).toBe(true)
    expect(document.activeElement).toBe(upper.panel)
    expect(document.body.style.position).toBe('fixed')

    upper.modal.closeTextModal()
    await flushFrame()

    expect(document.activeElement).toBe(lower.trigger)
    expect(document.body.style.position).toBe('')
  })
})
