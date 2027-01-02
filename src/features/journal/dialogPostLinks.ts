import type { Composer } from 'vue-i18n'
import type { Router } from 'vue-router'
import { isUuidV7String, matchesPublicId } from '@/types/publicId'
import { copyToClipboard } from '@/utils/modernAPIs'
import { postMediaPath } from '@/utils/postMediaLink'
import type { DialogDetail, GalleryItem } from './dialogMedia'
import type { JournalRuntime } from './runtime'

interface LinkCopy {
  path: string
  button: HTMLButtonElement
  controller?: AbortController
  manual?: { label: HTMLLabelElement; field: HTMLInputElement }
}

export function createDialogPostLinks(
  router: Router,
  ui: () => JournalRuntime['UI'],
  t: Composer['t']
) {
  let current: LinkCopy | undefined

  function openLabel({ post }: DialogDetail, item?: GalleryItem) {
    if (!item?.mediaId) return t('journal.actions.openPostNamed', { title: post.title })
    return t(item.video ? 'journal.gallery.openVideoInPost' : 'journal.gallery.openInPost')
  }

  function copyTarget({ post, items }: DialogDetail, item?: GalleryItem) {
    const id = (item ?? post).mediaId
    // A cover may come from an older summary, and a duplicated ID cannot identify a slide.
    const files = items.filter((file) => !file.previewOnly && matchesPublicId(file.mediaId, id))
    const file = files.length === 1 ? files[0] : undefined
    const label = file
      ? t(file.video ? 'journal.actions.copyVideoLink' : 'journal.actions.copyImageLink')
      : t('journal.actions.copyPostLink')
    return { label, path: postMediaPath(post.id, file?.mediaId) }
  }

  function render(detail: DialogDetail, item?: GalleryItem) {
    const { post } = detail
    const { escape: esc, icon } = ui()
    const label = esc(openLabel(detail, item))
    const href = esc(postMediaPath(post.id, (item ?? post).mediaId))
    const link = `<a data-dialog-detail class="${item ? 'icon-button' : 'text-button'}" href="${href}" title="${label}" aria-label="${label}">${icon('arrow-up-right')}</a>`
    if (!isUuidV7String(post.id)) return link
    const copyLabel = esc(copyTarget(detail, item).label)
    return `<button type="button" class="icon-button" id="dialog-copy-link" title="${copyLabel}" aria-label="${copyLabel}">${icon('copy')}</button>${link}`
  }

  function localize(root: Element, detail: DialogDetail, item?: GalleryItem) {
    const link = root.querySelector<HTMLAnchorElement>('a[data-dialog-detail]')
    if (link) {
      link.title = openLabel(detail, item)
      link.setAttribute('aria-label', link.title)
    }
    const button = root.querySelector<HTMLButtonElement>('#dialog-copy-link')
    if (button) {
      button.title = copyTarget(detail, item).label
      button.setAttribute('aria-label', button.title)
    }
    const hint = root.querySelector('.dialog-link-field span')
    if (hint) hint.textContent = t('journal.actions.copyManually')
  }

  function manualLink(dialog: HTMLElement, url: string) {
    const host = dialog.querySelector('.detail-actions, .gallery-toolbar > div:first-child')!
    const label = document.createElement('label')
    label.className = 'dialog-link-field'
    const hint = document.createElement('span')
    hint.setAttribute('role', 'status')
    hint.textContent = t('journal.actions.copyManually')
    const field = document.createElement('input')
    field.readOnly = true
    field.dir = 'ltr'
    field.value = url
    label.append(hint, field)
    host.append(label)
    return { label, field }
  }

  function markBusy(button: HTMLButtonElement) {
    button.setAttribute('aria-busy', 'true')
    button.setAttribute('aria-disabled', 'true')
  }

  function clearBusy(state: LinkCopy) {
    delete state.controller
    state.button.removeAttribute('aria-busy')
    state.button.removeAttribute('aria-disabled')
  }

  function cancel() {
    if (!current) return
    current.controller?.abort()
    clearBusy(current)
    current.manual?.label.remove()
    current = undefined
  }

  // Hydrating a preview replaces its controls synchronously, even for an unchanged link.
  function refresh(detail: DialogDetail, renderPost: (detail: DialogDetail) => void) {
    const state = current
    if (!state || state.path !== copyTarget(detail).path) return renderPost(detail)
    const focused = document.activeElement
    const field = state.manual?.field
    const start = field?.selectionStart
    const end = field?.selectionEnd
    const direction = field?.selectionDirection
    current = undefined
    renderPost(detail)
    const button = document.querySelector<HTMLButtonElement>('#app-dialog[open] #dialog-copy-link')
    if (!button) {
      state.controller?.abort()
      return
    }
    const restoreButton = focused === state.button
    state.button = button
    current = state
    if (state.controller) markBusy(button)
    if (state.manual) button.parentElement!.append(state.manual.label)
    if (restoreButton) button.focus({ preventScroll: true })
    if (field && focused === field) {
      field.focus({ preventScroll: true })
      field.setSelectionRange(start ?? 0, end ?? 0, direction ?? 'none')
    }
  }

  async function copy(button: HTMLButtonElement, detail: DialogDetail, item?: GalleryItem) {
    const dialog = button.closest<HTMLDialogElement>('#app-dialog[open]')
    if (!dialog || current?.controller || !isUuidV7String(detail.post.id)) return
    const { path } = copyTarget(detail, item)
    const href = router.resolve(path).href
    const url = new URL(href, window.location.origin).toString()
    const controller = new AbortController()
    current ??= { path, button }
    const state = current
    state.controller = controller
    markBusy(button)
    const copied = await copyToClipboard(url, controller.signal, dialog)
    if (controller.signal.aborted) return
    if (!dialog.open || !state.button.isConnected) return cancel()
    if (copied) {
      if (state.manual?.field === document.activeElement)
        state.button.focus({ preventScroll: true })
      cancel()
      ui().toast(t('comment.shareSuccess'), undefined, { type: 'success' })
      return
    }
    clearBusy(state)
    state.manual ??= manualLink(dialog, url)
    if (document.activeElement === state.button) {
      state.manual.field.focus()
      state.manual.field.select()
    }
  }

  return { render, localize, copy, cancel, refresh }
}
