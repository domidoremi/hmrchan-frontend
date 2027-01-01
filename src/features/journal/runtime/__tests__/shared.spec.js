import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installUI } from '../shared.js'

let runtime, dialog, body, lifetime
const content = (label, action = 'data-dialog-like="post"') =>
  `<h2 id="dialog-title">${label}</h2><button ${action}>Action</button>`
beforeEach(() => {
  document.body.innerHTML =
    '<button id="outside">Open</button><dialog id="app-dialog"><div class="dialog-head"><button data-close>Close</button></div><div id="dialog-content"></div></dialog><div id="toast"></div>'
  lifetime = new AbortController()
  const scopedDocument = new Proxy(document, {
    get(target, key) {
      if (key === 'addEventListener')
        return (name, handler, options) =>
          target.addEventListener(name, handler, { ...options, signal: lifetime.signal })
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  runtime = {
    SpatialMotion: { dialog: vi.fn() },
    Atelier: { dialog: vi.fn(), clearDialogFlight: vi.fn(), closeDialog: vi.fn() },
  }
  dialog = document.querySelector('dialog')
  body = document.querySelector('#dialog-content')
  body.getAnimations = () => []
  dialog.showModal = () => {
    dialog.open = true
  }
  dialog.close = () => {
    dialog.open = false
    dialog.dispatchEvent(new Event('close'))
  }
  installUI(runtime, { document: scopedDocument })
})
afterEach(() => {
  lifetime.abort()
  document.body.innerHTML = ''
  document.body.classList.remove('app-dialog-open')
})

describe('dialog refresh and navigation', () => {
  it('keeps reading position and action focus when the same post receives full content', () => {
    const view = { key: 'post:one', label: 'Details', render: vi.fn() }
    runtime.UI.openDialog(content('Preview'), 'detail-dialog', view)
    body.querySelector('button').focus()
    body.scrollTop = 185
    runtime.UI.openDialog(content('Full content'), 'detail-dialog', view)
    expect(body.scrollTop).toBe(185)
    expect(document.activeElement.getAttribute('data-dialog-like')).toBe('post')
    expect(runtime.SpatialMotion.dialog).toHaveBeenCalledTimes(1)
    expect(runtime.Atelier.dialog).toHaveBeenCalledTimes(1)
    expect(dialog.querySelector('[data-dialog-back]').hidden).toBe(true)
  })
  it('keeps focus on the persistent close button during refresh', () => {
    const view = { key: 'post:one' }
    runtime.UI.openDialog(content('Preview'), '', view)
    const close = dialog.querySelector('[data-close]')
    close.focus()
    runtime.UI.openDialog(content('Full'), '', view)
    expect(document.activeElement).toBe(close)
  })
  it('falls back to the heading if a refreshed action disappears', () => {
    const view = { key: 'post:one' }
    runtime.UI.openDialog(content('Preview'), '', view)
    body.querySelector('button').focus()
    runtime.UI.openDialog('<h2 id="dialog-title">Full</h2>', '', view)
    expect(document.activeElement.id).toBe('dialog-title')
  })
  it('restores search text, scroll and focus when returning from a detail view', () => {
    const search = {
      key: 'search',
      label: 'Search',
      render: () =>
        runtime.UI.openDialog(
          '<h2 id="dialog-title">Search</h2><input id="query"><button data-dialog-post="one">Result</button>',
          'search-dialog',
          search
        ),
    }
    document.querySelector('#outside').focus()
    search.render()
    body.querySelector('input').value = 'Changed query'
    body.querySelector('button').focus()
    body.scrollTop = 210
    runtime.UI.openDialog(content('Detail'), 'detail-dialog', { key: 'post:one', render: vi.fn() })
    expect(body.scrollTop).toBe(0)
    expect(document.activeElement.id).toBe('dialog-title')
    dialog.querySelector('[data-dialog-back]').click()
    expect(body.querySelector('input').value).toBe('Changed query')
    expect(body.scrollTop).toBe(210)
    expect(document.activeElement.dataset.dialogPost).toBe('one')
    runtime.UI.closeDialog()
    expect(document.activeElement.id).toBe('outside')
  })
  it('preserves the selected gallery control when changing images', () => {
    const view = { key: 'gallery' }
    runtime.UI.openDialog(content('First', 'data-real-gallery-step="1"'), 'gallery-dialog', view)
    body.querySelector('button').focus()
    runtime.UI.openDialog(content('Second', 'data-real-gallery-step="1"'), 'gallery-dialog', view)
    expect(document.activeElement.dataset.realGalleryStep).toBe('1')
    expect(runtime.SpatialMotion.dialog).toHaveBeenCalledTimes(1)
  })

  it('unlocks and restores focus without waiting for a native close notification', () => {
    const closed = vi.fn()
    document.addEventListener('dialogclosed', closed, { signal: lifetime.signal })
    document.querySelector('#outside').focus()
    runtime.UI.openDialog(content('Details'), 'detail-dialog', { key: 'post:one' })
    dialog.close = () => {
      dialog.open = false
    }
    runtime.UI.closeDialog()
    expect(closed).toHaveBeenCalledOnce()
    expect(document.body.classList.contains('app-dialog-open')).toBe(false)
    expect(document.activeElement.id).toBe('outside')
    const other = document.createElement('button')
    document.body.append(other)
    other.focus()
    dialog.dispatchEvent(new Event('close'))
    expect(closed).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(other)
  })

  it('unmounts rendered content on replacement or after the closing animation', () => {
    const host = document.createElement('div')
    host.innerHTML = content('Profile')
    const unmount = vi.fn()
    const show = () =>
      runtime.UI.openDialog(host, 'author-dialog', {
        key: 'author:one',
        render: show,
        unmount,
      })
    show()
    expect(body.firstElementChild).toBe(host)
    runtime.UI.openDialog(content('Post'), 'post-dialog', { key: 'post:one' })
    expect(unmount).toHaveBeenCalledOnce()
    dialog.querySelector('[data-dialog-back]').click()
    expect(body.firstElementChild).toBe(host)
    let finish
    runtime.Atelier.closeDialog.mockImplementation((element, _immediate, onClosed) => {
      finish = () => {
        element.open = false
        onClosed()
      }
      return true
    })
    runtime.UI.closeDialog()
    expect(unmount).toHaveBeenCalledOnce()
    finish()
    expect(unmount).toHaveBeenCalledTimes(2)
  })

  it('keeps the scroll lock until animated closing finishes and ignores a late close after reopening', () => {
    const closed = vi.fn()
    document.addEventListener('dialogclosed', closed, { signal: lifetime.signal })
    let complete
    runtime.Atelier.closeDialog.mockImplementation((element, _immediate, onClosed) => {
      complete = () => {
        element.open = false
        onClosed()
      }
      return true
    })
    document.querySelector('#outside').focus()
    runtime.UI.openDialog(content('First'), '', { key: 'post:one' })
    runtime.UI.closeDialog()
    expect(closed).not.toHaveBeenCalled()
    expect(dialog.open).toBe(true)
    expect(document.body.classList.contains('app-dialog-open')).toBe(true)
    complete()
    expect(closed).toHaveBeenCalledOnce()
    expect(dialog.open).toBe(false)
    expect(document.body.classList.contains('app-dialog-open')).toBe(false)
    expect(document.activeElement.id).toBe('outside')
    runtime.UI.openDialog(content('Second'), '', { key: 'post:two' })
    const focused = document.activeElement
    dialog.dispatchEvent(new Event('close'))
    expect(closed).toHaveBeenCalledOnce()
    expect(dialog.open).toBe(true)
    expect(document.body.classList.contains('app-dialog-open')).toBe(true)
    expect(document.activeElement).toBe(focused)
    dialog.close()
    expect(closed).toHaveBeenCalledTimes(2)
  })
})

describe('dialog view lifetimes', () => {
  function view(key, onDiscard = vi.fn()) {
    const descriptor = { key, label: key, onDiscard, render: () => open(descriptor) }
    return descriptor
  }
  function open(descriptor) {
    runtime.UI.openDialog(content(descriptor.key), 'detail-dialog', { ...descriptor })
  }

  it('keeps current and returnable lifetimes through refreshes and discards only the page left by Back', () => {
    const first = view('discussion:one')
    const second = view('discussion:two')
    open(first)
    open(second)
    open({ ...second })
    expect(first.onDiscard).not.toHaveBeenCalled()
    expect(second.onDiscard).not.toHaveBeenCalled()

    dialog.querySelector('[data-dialog-back]').click()
    expect(body.querySelector('h2').textContent).toBe(first.key)
    expect(first.onDiscard).not.toHaveBeenCalled()
    expect(second.onDiscard).toHaveBeenCalledTimes(1)

    open({ ...first })
    expect(first.onDiscard).not.toHaveBeenCalled()
    runtime.UI.closeDialog(true)
    expect(first.onDiscard).toHaveBeenCalledTimes(1)
    expect(second.onDiscard).toHaveBeenCalledTimes(1)
  })

  it('discards the previous lifetime when a same-key refresh supplies a different callback', () => {
    const previous = view('discussion:one')
    const replacement = view(previous.key)
    open(previous)
    open(replacement)
    expect(previous.onDiscard).toHaveBeenCalledTimes(1)
    expect(replacement.onDiscard).not.toHaveBeenCalled()

    runtime.UI.closeDialog(true)
    expect(previous.onDiscard).toHaveBeenCalledTimes(1)
    expect(replacement.onDiscard).toHaveBeenCalledTimes(1)
  })

  it('discards only the views removed when navigation returns to an existing history key', () => {
    const [first, target, third, fourth] = ['one', 'two', 'three', 'four'].map((key) =>
      view(`discussion:${key}`)
    )
    for (const descriptor of [first, target, third, fourth]) open(descriptor)
    open({ ...target })
    expect(first.onDiscard).not.toHaveBeenCalled()
    expect(target.onDiscard).not.toHaveBeenCalled()
    expect(third.onDiscard).toHaveBeenCalledTimes(1)
    expect(fourth.onDiscard).toHaveBeenCalledTimes(1)

    dialog.querySelector('[data-dialog-back]').click()
    expect(body.querySelector('h2').textContent).toBe(first.key)
    expect(first.onDiscard).not.toHaveBeenCalled()
    expect(target.onDiscard).toHaveBeenCalledTimes(1)
    runtime.UI.closeDialog(true)
    for (const descriptor of [first, target, third, fourth])
      expect(descriptor.onDiscard).toHaveBeenCalledTimes(1)
  })

  it('retains twelve history entries and discards only the oldest when another is added', () => {
    const views = Array.from({ length: 14 }, (_, index) => view(`discussion:${index}`))
    for (const descriptor of views.slice(0, 13)) open(descriptor)
    for (const descriptor of views) expect(descriptor.onDiscard).not.toHaveBeenCalled()

    open(views[13])
    expect(views[0].onDiscard).toHaveBeenCalledTimes(1)
    for (const descriptor of views.slice(1)) expect(descriptor.onDiscard).not.toHaveBeenCalled()
    runtime.UI.closeDialog(true)
    for (const descriptor of views) expect(descriptor.onDiscard).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['UI close', () => runtime.UI.closeDialog()],
    ['immediate UI close', () => runtime.UI.closeDialog(true)],
    ['native close', () => dialog.close()],
  ])('discards the current view and history once on %s', (_label, close) => {
    const first = view('discussion:one')
    const second = view('discussion:two')
    open(first)
    open(second)
    close()
    expect(first.onDiscard).toHaveBeenCalledTimes(1)
    expect(second.onDiscard).toHaveBeenCalledTimes(1)

    dialog.dispatchEvent(new Event('close'))
    runtime.UI.closeDialog(true)
    runtime.UI.dispose()
    expect(first.onDiscard).toHaveBeenCalledTimes(1)
    expect(second.onDiscard).toHaveBeenCalledTimes(1)
  })

  it('notifies a shared lifetime once when multiple descriptors leave together', () => {
    const onDiscard = vi.fn()
    open(view('discussion:one', onDiscard))
    open(view('discussion:one:replies', onDiscard))
    runtime.UI.closeDialog(true)
    expect(onDiscard).toHaveBeenCalledTimes(1)
    runtime.UI.dispose()
    expect(onDiscard).toHaveBeenCalledTimes(1)
  })

  it('retains lifetimes until animated closing finishes and releases them once', () => {
    let complete
    runtime.Atelier.closeDialog.mockImplementation((element, _immediate, onClosed) => {
      complete = () => {
        element.close()
        onClosed()
      }
      return true
    })
    const first = view('discussion:one')
    const second = view('discussion:two')
    open(first)
    open(second)
    runtime.UI.closeDialog()
    expect(dialog.open).toBe(true)
    expect(first.onDiscard).not.toHaveBeenCalled()
    expect(second.onDiscard).not.toHaveBeenCalled()

    complete()
    expect(dialog.open).toBe(false)
    expect(first.onDiscard).toHaveBeenCalledTimes(1)
    expect(second.onDiscard).toHaveBeenCalledTimes(1)
    complete()
    runtime.UI.dispose()
    expect(first.onDiscard).toHaveBeenCalledTimes(1)
    expect(second.onDiscard).toHaveBeenCalledTimes(1)
  })

  it('ignores late close notifications from the previous dialog after reopening', () => {
    let onClosed
    runtime.Atelier.closeDialog.mockImplementation((_element, _immediate, callback) => {
      onClosed = callback
      return true
    })
    const previous = view('discussion:one')
    const current = view('discussion:two')
    open(previous)
    runtime.UI.closeDialog()
    dialog.open = false
    onClosed()
    expect(previous.onDiscard).toHaveBeenCalledTimes(1)

    open(current)
    dialog.dispatchEvent(new Event('close'))
    onClosed()
    expect(dialog.open).toBe(true)
    expect(current.onDiscard).not.toHaveBeenCalled()
    expect(previous.onDiscard).toHaveBeenCalledTimes(1)
    runtime.Atelier.closeDialog.mockReturnValue(false)
    runtime.UI.closeDialog(true)
    expect(current.onDiscard).toHaveBeenCalledTimes(1)
  })

  it('discards the current view and returnable history once when disposed', () => {
    const first = view('discussion:one')
    const second = view('discussion:two')
    open(first)
    open(second)
    runtime.UI.dispose()
    expect(first.onDiscard).toHaveBeenCalledTimes(1)
    expect(second.onDiscard).toHaveBeenCalledTimes(1)

    runtime.UI.dispose()
    dialog.close()
    expect(first.onDiscard).toHaveBeenCalledTimes(1)
    expect(second.onDiscard).toHaveBeenCalledTimes(1)
  })

  it('discards retained lifetimes when disposed during animated closing', () => {
    let complete
    runtime.Atelier.closeDialog.mockImplementation((element, _immediate, onClosed) => {
      complete = () => {
        element.close()
        onClosed()
      }
      return true
    })
    const first = view('discussion:one')
    const second = view('discussion:two')
    open(first)
    open(second)
    runtime.UI.closeDialog()
    expect(first.onDiscard).not.toHaveBeenCalled()
    expect(second.onDiscard).not.toHaveBeenCalled()

    runtime.UI.dispose()
    expect(first.onDiscard).toHaveBeenCalledTimes(1)
    expect(second.onDiscard).toHaveBeenCalledTimes(1)
    complete()
    expect(first.onDiscard).toHaveBeenCalledTimes(1)
    expect(second.onDiscard).toHaveBeenCalledTimes(1)
  })
})

describe('dialog backdrop gestures', () => {
  beforeEach(() => {
    document.querySelector('#outside').focus()
    runtime.UI.openDialog(content('Details'), 'detail-dialog', { key: 'post:one' })
    dialog.getBoundingClientRect = () => ({ left: 100, top: 100, right: 300, bottom: 300 })
  })
  function pointer(target, type, options = {}) {
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId: 1,
        clientX: 50,
        clientY: 150,
        ...options,
      })
    )
  }
  function click(options = {}) {
    pointer(dialog, 'click', { detail: 1, ...options })
  }
  function clickBackdrop() {
    pointer(dialog, 'pointerdown')
    pointer(dialog, 'pointerup')
    click()
  }

  it('closes on a complete backdrop click and restores the opener focus', () => {
    clickBackdrop()
    expect(dialog.open).toBe(false)
    expect(document.activeElement.id).toBe('outside')
  })
  it.each(['content', 'padding'])(
    'keeps the dialog open after dragging from %s to the backdrop',
    (start) => {
      pointer(start === 'content' ? body.querySelector('button') : dialog, 'pointerdown', {
        clientX: 150,
        clientY: 150,
      })
      pointer(dialog, 'pointerup')
      click()
      expect(dialog.open).toBe(true)
      clickBackdrop()
      expect(dialog.open).toBe(false)
    }
  )
  it('keeps the dialog open after dragging from the backdrop into its padding', () => {
    pointer(dialog, 'pointerdown')
    pointer(dialog, 'pointerup', { clientX: 150, clientY: 150 })
    click({ clientX: 150, clientY: 150 })
    expect(dialog.open).toBe(true)
  })
  it.each([
    ['pointer cancellation', () => pointer(dialog, 'pointercancel')],
    ['content refresh', () => runtime.UI.openDialog(content('Updated'), '', { key: 'post:one' })],
    [
      'UI close and reopen',
      () => {
        runtime.UI.closeDialog(true)
        runtime.UI.openDialog(content('Reopened'), '', { key: 'post:two' })
      },
    ],
    [
      'native close and reopen',
      () => {
        dialog.close()
        runtime.UI.openDialog(content('Reopened'), '', { key: 'post:two' })
      },
    ],
  ])('ignores an old gesture after %s and accepts the next complete click', (_label, interrupt) => {
    pointer(dialog, 'pointerdown')
    interrupt()
    pointer(dialog, 'pointerup')
    click()
    expect(dialog.open).toBe(true)
    clickBackdrop()
    expect(dialog.open).toBe(false)
  })
  it('does not combine pointer events from different pointers', () => {
    pointer(dialog, 'pointerdown')
    pointer(dialog, 'pointerup', { pointerId: 2 })
    click()
    expect(dialog.open).toBe(true)
    clickBackdrop()
    expect(dialog.open).toBe(false)
  })
  it('does not apply a completed gesture to a click from another pointer', () => {
    pointer(dialog, 'pointerdown')
    pointer(dialog, 'pointerup')
    click({ pointerId: 2 })
    expect(dialog.open).toBe(true)
  })
  it.each([
    ['close button', () => dialog.querySelector('[data-close]').click()],
    ['Escape', () => dialog.dispatchEvent(new Event('cancel', { cancelable: true }))],
    ['non-pointer backdrop activation', () => click({ detail: 0 })],
  ])('preserves %s closing without a pointer gesture', (_label, close) => {
    close()
    expect(dialog.open).toBe(false)
  })
  it('removes pointer and click handlers when disposed', () => {
    runtime.UI.dispose()
    clickBackdrop()
    expect(runtime.Atelier.closeDialog).not.toHaveBeenCalled()
    expect(dialog.open).toBe(true)
  })
})

describe('dialog keyboard boundaries', () => {
  function showActions() {
    runtime.UI.openDialog(
      '<h2 id="dialog-title">Details</h2><button id="action">Action</button><a id="detail" href="/post/one">Full detail</a><a id="skip" href="/post/two" tabindex="-1">Skip</a><button id="disabled" disabled>Disabled</button><button id="hidden" hidden>Hidden</button>',
      'detail-dialog',
      { key: 'post:one' }
    )
    for (const element of dialog.querySelectorAll('button,a'))
      element.getClientRects = () => (element.hidden ? [] : [{ width: 20, height: 20 }])
  }
  function keydown(target, key, options = {}) {
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...options,
    })
    target.dispatchEvent(event)
    return event
  }
  const tab = (target, options) => keydown(target, 'Tab', options)
  it.each(['data-dialog-save', 'data-dialog-like'])('requires a fresh Enter for %s', (action) => {
    runtime.UI.openDialog(content('Post', action), 'detail-dialog')
    const button = body.querySelector('button')
    expect(keydown(button, 'Enter').defaultPrevented).toBe(false)
    expect(keydown(button, 'Enter', { repeat: true }).defaultPrevented).toBe(true)
    runtime.UI.closeDialog(true)
    expect(keydown(button, 'Enter', { repeat: true }).defaultPrevented).toBe(false)
  })
  it('keeps repeated Enter available for gallery controls and comment text', () => {
    runtime.UI.openDialog(
      content('Gallery', 'data-real-gallery-step="1"') + '<textarea></textarea>'
    )
    for (const target of body.querySelectorAll('button,textarea')) {
      expect(keydown(target, 'Enter', { repeat: true }).defaultPrevented).toBe(false)
    }
  })
  it('cycles from the final detail link while preserving skipped controls', () => {
    showActions()
    const detail = body.querySelector('#detail')
    expect(detail.getAttribute('tabindex')).toBe('0')
    expect(body.querySelector('#skip').getAttribute('tabindex')).toBe('-1')
    detail.focus()
    expect(tab(detail).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(dialog.querySelector('[data-close]'))
    expect(tab(document.activeElement, { shiftKey: true }).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(detail)
  })
  it('uses the current controls after a dialog refresh', () => {
    showActions()
    runtime.UI.openDialog(
      '<h2 id="dialog-title">Updated</h2><a id="new-detail" href="/post/one">Full detail</a>',
      'detail-dialog',
      { key: 'post:one' }
    )
    const detail = body.querySelector('#new-detail')
    detail.getClientRects = () => [{ width: 20, height: 20 }]
    detail.focus()
    tab(detail)
    expect(document.activeElement).toBe(dialog.querySelector('[data-close]'))
  })
  it('reaches the last action from a backwards Tab on the heading', () => {
    showActions()
    const heading = body.querySelector('#dialog-title')
    heading.focus()
    expect(tab(heading, { shiftKey: true }).defaultPrevented).toBe(true)
    expect(document.activeElement.id).toBe('detail')
  })
  it.each([
    { isComposing: true, keyCode: 9 },
    { isComposing: false, keyCode: 229 },
  ])('leaves composing Tab with the reply input ($isComposing, $keyCode)', (options) => {
    runtime.UI.openDialog(
      '<h2 id="dialog-title">Discussion</h2><form><input id="reply"><button disabled>Reply</button></form>',
      'discussion-dialog',
      { key: 'discussion:one' }
    )
    for (const element of dialog.querySelectorAll('button,input'))
      element.getClientRects = () => (element.hidden ? [] : [{ width: 20, height: 20 }])
    const reply = body.querySelector('#reply')
    reply.focus()

    const event = tab(reply, options)

    expect(document.activeElement).toBe(reply)
    expect(event.defaultPrevented).toBe(false)
    expect(tab(reply).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(dialog.querySelector('[data-close]'))
    expect(tab(document.activeElement, { shiftKey: true }).defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(reply)
  })
  it('keeps browser shortcuts and closed-dialog events available', () => {
    showActions()
    const detail = body.querySelector('#detail')
    detail.focus()
    expect(tab(detail, { ctrlKey: true }).defaultPrevented).toBe(false)
    expect(tab(detail, { altKey: true }).defaultPrevented).toBe(false)
    runtime.UI.closeDialog(true)
    expect(tab(detail).defaultPrevented).toBe(false)
  })
  it('removes the keyboard handler with the runtime', () => {
    showActions()
    const detail = body.querySelector('#detail')
    detail.focus()
    runtime.UI.dispose()
    expect(tab(detail).defaultPrevented).toBe(false)
  })
})
