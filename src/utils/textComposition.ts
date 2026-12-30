export function createTextComposition(
  pause: () => void,
  commit: (value: string, resumed: boolean) => void
) {
  let composition: 'started' | 'inferred' | undefined
  function handle(event: Event) {
    const input = event.currentTarget
    if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return
    if (event.type === 'compositionstart') {
      composition = 'started'
      pause()
      return
    }
    if (event.type === 'input') {
      // An explicit composition may include ordinary input events before it ends.
      if (composition === 'started') return
      if (event instanceof InputEvent && event.isComposing) {
        composition = 'inferred'
        pause()
        return
      }
    } else if (!composition) return
    const resumed = Boolean(composition)
    composition = undefined
    commit(input.value, resumed)
  }
  return { handle, isComposing: () => Boolean(composition) }
}
