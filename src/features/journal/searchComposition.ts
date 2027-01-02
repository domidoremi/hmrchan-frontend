import { createTextComposition } from '@/utils/textComposition'

export function bindSearchComposition(
  input: HTMLInputElement,
  pause: () => void,
  commit: () => void,
  openPage: (term: string, unchanged: () => boolean) => Promise<void>
) {
  const home = document.querySelector<HTMLButtonElement>('[data-search-home]')!
  const submit = document.querySelector<HTMLButtonElement>('[data-search-all]')!
  let pending: { action: HTMLButtonElement } | undefined
  const composition = createTextComposition(
    () => {
      pause()
      clearPending()
    },
    () => {
      commit()
      clearPending()
    }
  )
  function clearPending() {
    pending?.action.removeAttribute('aria-busy')
    pending = undefined
    refresh()
  }
  function refresh() {
    const empty = !input.value.trim()
    const busy = !!pending
    for (const action of [home, submit]) {
      action.hidden = action === home ? !empty : empty
      // Keep a focused button in the tab order while its navigation is pending.
      action.disabled =
        action.hidden || composition.isComposing() || (busy && action !== document.activeElement)
      action.setAttribute('aria-disabled', String(action.disabled || busy))
    }
  }
  async function open(action: HTMLButtonElement) {
    const term = input.value.trim()
    if (pending || composition.isComposing() || action !== (term ? submit : home)) return
    // An edit, even the start of IME composition, supersedes a slow navigation.
    const attempt = { action }
    pending = attempt
    action.setAttribute('aria-busy', 'true')
    refresh()
    try {
      await openPage(term, () => pending === attempt && input.value.trim() === term)
    } finally {
      if (pending === attempt) clearPending()
    }
  }
  home.addEventListener('click', () => void open(home))
  submit.addEventListener('click', () => void open(submit))
  for (const event of ['input', 'compositionstart', 'compositionend'])
    input.addEventListener(event, composition.handle)
  input.addEventListener('keydown', (event) => {
    if (
      event.key !== 'Enter' ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      composition.isComposing()
    )
      return
    event.preventDefault()
    void open(submit)
  })
  refresh()
  return () => {
    if (!composition.isComposing()) commit()
  }
}
