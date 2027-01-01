import { vi } from 'vitest'

export function prepareJournalDialogHost() {
  document.body.innerHTML =
    '<main id="main-content"></main><dialog id="app-dialog"><div class="dialog-head"><button data-close>Close</button></div><div id="dialog-content"></div></dialog><div id="toast"></div>'
  return installDialogMethods(document.querySelector<HTMLDialogElement>('#app-dialog')!)
}

export function installDialogMethods(dialog: HTMLDialogElement) {
  const content = dialog.querySelector<HTMLElement>('#dialog-content')!
  content.getAnimations = () => []
  dialog.showModal = vi.fn(() => {
    dialog.open = true
  })
  dialog.close = () => {
    dialog.open = false
    dialog.dispatchEvent(new Event('close'))
  }
  return { dialog, content }
}
