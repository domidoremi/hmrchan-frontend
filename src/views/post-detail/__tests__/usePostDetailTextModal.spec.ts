import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, type EffectScope } from 'vue'

import { lockBodyScroll, unlockBodyScroll } from '@/utils/bodyScrollLock'

import { usePostDetailTextModal } from '../usePostDetailTextModal'

vi.mock('@/utils/bodyScrollLock', () => ({
  lockBodyScroll: vi.fn(),
  unlockBodyScroll: vi.fn(),
}))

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
  let scopes: EffectScope[] = []

  beforeEach(() => {
    document.body.innerHTML = ''
    vi.mocked(lockBodyScroll).mockClear()
    vi.mocked(unlockBodyScroll).mockClear()
  })

  afterEach(() => {
    scopes.forEach((scope) => scope.stop())
    scopes = []
    document.body.innerHTML = ''
  })

  it('keeps the read-full-text affordance aligned with description length', () => {
    const subject = createTextModalSubject('short copy')
    scopes.push(subject.scope)

    expect(subject.modal.shouldShowReadFullText.value).toBe(false)

    subject.detailDescription.value = 'x'.repeat(281)

    expect(subject.modal.shouldShowReadFullText.value).toBe(true)
  })

  it('does not open without text content', () => {
    const subject = createTextModalSubject('')
    scopes.push(subject.scope)

    subject.modal.openTextModal()

    expect(subject.modal.isTextModalOpen.value).toBe(false)
    expect(lockBodyScroll).not.toHaveBeenCalled()
    expect(unlockBodyScroll).not.toHaveBeenCalled()
  })

  it('locks scroll, focuses the panel, and closes on Escape', async () => {
    const subject = createTextModalSubject()
    scopes.push(subject.scope)

    subject.modal.openTextModal()
    await nextTick()
    await nextTick()

    expect(subject.modal.isTextModalOpen.value).toBe(true)
    expect(lockBodyScroll).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(subject.panel)

    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    window.dispatchEvent(escape)
    await nextTick()
    await nextTick()

    expect(escape.defaultPrevented).toBe(true)
    expect(subject.modal.isTextModalOpen.value).toBe(false)
    expect(unlockBodyScroll).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(subject.trigger)
  })

  it.each([
    { isComposing: true },
    { keyCode: 229 },
    { defaultPrevented: true },
    { repeat: true },
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { shiftKey: true },
  ])('leaves the text open while another control handles Escape (%j)', async (options) => {
    const subject = createTextModalSubject()
    scopes.push(subject.scope)
    subject.modal.openTextModal()
    await nextTick()
    await nextTick()

    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, ...options })
    if ('defaultPrevented' in options) event.preventDefault()
    window.dispatchEvent(event)
    await nextTick()

    expect(event.defaultPrevented).toBe('defaultPrevented' in options)
    expect(subject.modal.isTextModalOpen.value).toBe(true)
    expect(unlockBodyScroll).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(subject.panel)
  })

  it('preserves focus moved outside while the text panel is closing', async () => {
    const subject = createTextModalSubject()
    scopes.push(subject.scope)
    const destination = document.createElement('button')
    document.body.appendChild(destination)

    subject.modal.openTextModal()
    await nextTick()
    await nextTick()
    expect(document.activeElement).toBe(subject.panel)
    subject.modal.closeTextModal()
    destination.focus()
    await nextTick()
    await nextTick()

    expect(unlockBodyScroll).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(destination)
  })

  it('balances repeated activation and release without taking focus from the next page', async () => {
    const subject = createTextModalSubject()
    scopes.push(subject.scope)
    const nextPage = document.createElement('button')
    document.body.appendChild(nextPage)

    subject.modal.openTextModal()
    await nextTick()
    subject.modal.resumeTextModalBindings()
    subject.modal.resumeTextModalBindings()

    subject.modal.releaseTextModalBindings()
    subject.modal.releaseTextModalBindings()
    nextPage.focus()
    await nextTick()
    await nextTick()

    expect(subject.modal.isTextModalOpen.value).toBe(false)
    expect(lockBodyScroll).toHaveBeenCalledOnce()
    expect(unlockBodyScroll).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(nextPage)
  })

  it('does not focus a panel that was closed before its render completed', async () => {
    const subject = createTextModalSubject()
    scopes.push(subject.scope)
    const focus = vi.spyOn(subject.panel, 'focus')

    subject.modal.openTextModal()
    await nextTick()
    subject.modal.closeTextModal()
    await nextTick()
    await nextTick()

    expect(focus).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(subject.trigger)
  })
})
